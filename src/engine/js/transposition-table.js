import { collectSearchMetrics, searchProfile } from '../core/search-config.js';

// 定长槽位 TT：8 字节 AoS + generation O(1) clear。
// 长度取 2^22：d8 约 110 万独特局面时负载~0.27，显著低于 2^21 下的冲突覆盖率。
export const TT_DEFAULT_SIZE = 1 << 22; // 4194304
export const TT_SMALL_SIZE = 1 << 21; // 2097152
export const TT_FLAG_EXACT = 0;
export const TT_FLAG_LOWER = 1;
export const TT_FLAG_UPPER = 2;
// word0: check:0-16 | gen:17-24 | flag:25-26 | depth:27-31
// word1: value18:0-17 | move:18-31
// 下标取 key（主 Zobrist 哈希 + 行棋方）的低位；槽内的 17 位校验取自另一个独立的哈希。
// 两者不重叠：2^22 的表合计 39 位，不同局面撞进同一槽且通过校验的概率是 2^-17。
export const TT_W0_CHECK_MASK = 0x1FFFF;
// 每槽另用一位记录是否占用。多数查询落在空槽，看位图就能判定，不必访问大得多、几乎总在缓存之外的主表。
// 位图只有 512 KB，能留在二级缓存里。若每槽改存 1 字节校验标签，过滤更准，但 4 MB 放不进二级缓存，
// d12 反而慢约 7%。对局中途表快填满时，位图同样不比标签慢。
const TT_W0_GEN_SHIFT = 17;
const TT_W0_GEN_CLEAR = ~(0xFF << TT_W0_GEN_SHIFT);
// 下标用不到更高的位。调用方先截断，键就落在 V8 的小整数范围内，传参不必装箱。
export const TT_KEY_BITS = 0x3FFFFFFF;
export const TT_W0_FLAG_SHIFT = 25;
export const TT_W0_DEPTH_SHIFT = 27;
const TT_W1_VALUE_MASK = 0x3FFFF;
export const TT_W1_MOVE_SHIFT = 18;
const TT_W1_MOVE_MASK = 0x3FFF;
const TT_VALUE_MIN = -131072;
const TT_VALUE_MAX = 131071;
const TT_DEPTH_MAX = 31;
const TT_GEN_MASK8 = 0xFF;

export class TranspositionTable {
    constructor(size = TT_DEFAULT_SIZE) {
        let n = size | 0;
        if (n < 1024) n = 1024;
        // 强制 2 的幂，便于 key & mask
        n = 1 << (32 - Math.clz32(n - 1));
        this.size = n;
        this.mask = n - 1;
        this.generation = 1;
        this.firstGeneration = 1;
        this.minGeneration = 1;
        this.retainedGenerations = 0;
        this.reuseScope = null;
        this.lastSearchPly = null;
        this.occupiedApprox = 0;
        this.data = new Int32Array(n << 1);
        this.occupied = new Int32Array(n >>> 5);

        this.stats = {
            hits: 0,
            misses: 0,
            exactHits: 0,
            lowerboundHits: 0,
            upperboundHits: 0,
            stores: 0,
            lruEvictions: 0,
            depthPreferredEvictions: 0,
            updatedStores: 0,
            retainedUpdates: 0,
            clears: 0,
            retainedSearches: 0,
            retainedEntriesAtStart: 0,
            historicalHits: 0,
            historicalReplacements: 0
        };
    }

    resize(size) {
        let n = size | 0;
        if (n < 1024) n = 1024;
        n = 1 << (32 - Math.clz32(n - 1));
        if (n === this.size) return false;
        this.size = n;
        this.mask = n - 1;
        this.generation = 1;
        this.firstGeneration = 1;
        this.minGeneration = 1;
        this.retainedGenerations = 0;
        this.reuseScope = null;
        this.lastSearchPly = null;
        this.occupiedApprox = 0;
        this.data = new Int32Array(n << 1);
        this.occupied = new Int32Array(n >>> 5);
        return true;
    }

    _writeSlot(base, checkBits, gen, flagCode, depth, value, move) {
        const d = depth > TT_DEPTH_MAX ? TT_DEPTH_MAX : (depth < 0 ? 0 : depth);
        let v = value | 0;
        if (v > TT_VALUE_MAX) v = TT_VALUE_MAX;
        else if (v < TT_VALUE_MIN) v = TT_VALUE_MIN;
        this.data[base] = checkBits
            | (gen << TT_W0_GEN_SHIFT)
            | (flagCode << TT_W0_FLAG_SHIFT)
            | (d << TT_W0_DEPTH_SHIFT);
        this.data[base + 1] = (v & TT_W1_VALUE_MASK) | ((move & TT_W1_MOVE_MASK) << TT_W1_MOVE_SHIFT);
    }

    store(key, check, depth, value, flag, bestMove) {
        const checkBits = check & TT_W0_CHECK_MASK;
        const index = key & this.mask;
        const base = index << 1;
        const gen = this.generation;
        // 遇到空槽直接写入，跳过原条目读取和代次检查。
        // 移位只取低 5 位，正好是字内的位置。
        const bits = this.occupied[index >>> 5];
        if (((bits >>> index) & 1) === 0) {
            this.occupied[index >>> 5] = bits | (1 << index);
            this._writeSlot(base, checkBits, gen, flag, depth, value, bestMove);
            if (collectSearchMetrics) {
                this.occupiedApprox++;
                this.stats.stores++;
            }
            return;
        }
        const word0 = this.data[base];
        const slotGen = (word0 >>> TT_W0_GEN_SHIFT) & TT_GEN_MASK8;
        const live = slotGen >= this.minGeneration;
        const flagCode = flag;

        if (live && (word0 & TT_W0_CHECK_MASK) === checkBits) {
            if (collectSearchMetrics) this.stats.updatedStores++;
            const slotDepth = word0 >>> TT_W0_DEPTH_SHIFT;
            // 更深 exact 不被更浅 bound 覆盖
            if (slotDepth > depth &&
                ((word0 >>> TT_W0_FLAG_SHIFT) & 3) === 0 && flagCode !== 0) {
                if (collectSearchMetrics) this.stats.retainedUpdates++;
                // The matching historical entry is useful in this search; refresh
                // its generation so it cannot expire while the current search runs.
                this.data[base] = (word0 & TT_W0_GEN_CLEAR) | (gen << TT_W0_GEN_SHIFT);
                return;
            }
            this._writeSlot(base, checkBits, gen, flagCode, depth, value, bestMove);
            if (collectSearchMetrics) this.stats.stores++;
            return;
        }

        if (live) {
            const historicalSlot = slotGen !== gen;
            const slotDepth = word0 >>> TT_W0_DEPTH_SHIFT;
            // Current-search entries remain depth preferred. A different-key
            // historical entry must never block the current generation.
            if (!historicalSlot && slotDepth > depth) {
                if (collectSearchMetrics) {
                    this.stats.retainedUpdates++;
                    this.stats.depthPreferredEvictions++;
                }
                return;
            }
            if (collectSearchMetrics) {
                this.stats.lruEvictions++;
                if (historicalSlot) this.stats.historicalReplacements++;
            }
        } else if (collectSearchMetrics) {
            this.occupiedApprox++;
        }

        this._writeSlot(base, checkBits, gen, flagCode, depth, value, bestMove);
        if (collectSearchMetrics) this.stats.stores++;
    }

    // 返回 packed 槽位基址；miss 为 -1。保持纯数值返回，避免热路径写共享对象。
    retrieve(key, check) {
        const index = key & this.mask;
        if (((this.occupied[index >>> 5] >>> index) & 1) === 0) {
            if (collectSearchMetrics) this.stats.misses++;
            return -1;
        }
        const base = index << 1;
        const word0 = this.data[base];
        const slotGen = (word0 >>> TT_W0_GEN_SHIFT) & TT_GEN_MASK8;
        if (slotGen < this.minGeneration || ((word0 ^ check) & TT_W0_CHECK_MASK) !== 0) {
            if (collectSearchMetrics) this.stats.misses++;
            return -1;
        }
        if (collectSearchMetrics) {
            this.stats.hits++;
            if (slotGen !== this.generation) this.stats.historicalHits++;
        }
        const flagCode = (word0 >>> TT_W0_FLAG_SHIFT) & 3;
        if (searchProfile) {
            if (flagCode === 0) this.stats.exactHits++;
            else if (flagCode === 1) this.stats.lowerboundHits++;
            else this.stats.upperboundHits++;
        }
        return base;
    }

    beginSearch(retainPrevious, maxAge = 1, reuseScope = null, searchPly = 0) {
        const canRetain = !!retainPrevious &&
            reuseScope != null &&
            reuseScope === this.reuseScope &&
            this.lastSearchPly != null &&
            searchPly === this.lastSearchPly + 2;
        this.generation = (this.generation + 1) & TT_GEN_MASK8;
        if (this.generation === 0) {
            this.generation = 1;
        }
        // Even a large maxAge must not reach across a reset or change of scope.
        if (!canRetain || this.generation === 1) {
            this.firstGeneration = this.generation;
            this.occupiedApprox = 0;
            // 位图清空后，旧主表内容在覆盖前不可见。
            this.occupied.fill(0);
        }
        this.retainedGenerations = Math.min(this.generation - this.firstGeneration, Math.max(1, maxAge | 0));
        // 代次回绕时位图已清空，非空槽的代次不可能大于当前代。
        this.minGeneration = this.generation - this.retainedGenerations;
        this.reuseScope = reuseScope;
        this.lastSearchPly = searchPly;
        if (collectSearchMetrics) {
            this.stats.clears++;
            if (this.retainedGenerations > 0) {
                this.stats.retainedSearches++;
                this.stats.retainedEntriesAtStart = Math.min(this.occupiedApprox, this.size);
            }
        }
    }

    clear() {
        this.beginSearch(false, 0, null, 0);
        this.lastSearchPly = null;
    }

    getStats() {
        const totalAccesses = this.stats.hits + this.stats.misses;
        const hitRate = totalAccesses > 0 ? (this.stats.hits / totalAccesses * 100).toFixed(2) : 0;
        const currentSize = Math.min(this.occupiedApprox, this.size);
        return {
            ...this.stats,
            totalAccesses,
            hitRate,
            currentSize,
            maxSize: this.size,
            fillPercentage: ((currentSize / this.size) * 100).toFixed(2)
        };
    }

    resetStats() {
        this.stats = {
            hits: 0,
            misses: 0,
            exactHits: 0,
            lowerboundHits: 0,
            upperboundHits: 0,
            stores: 0,
            lruEvictions: 0,
            depthPreferredEvictions: 0,
            updatedStores: 0,
            retainedUpdates: 0,
            clears: 0,
            retainedSearches: 0,
            retainedEntriesAtStart: 0,
            historicalHits: 0,
            historicalReplacements: 0
        };
    }
}

