export let searchProfile = false;
export let collectSearchMetrics = false;
export let searchLmrMinDepth = 3;
export let searchLmrMinMove = 5;
export let searchLmrMaxReduction = 2;
export let searchNmpMinDepth = 3;
export let searchNmpReduction = 2;
export let searchIterativeDepthLimit = 12;

/** @type {(info: Record<string, unknown>) => void} */
export const noopSearchProgress = () => {};

export const searchContext = {
    profile: searchProfile,
    collectMetrics: collectSearchMetrics,
    lmrMinDepth: searchLmrMinDepth,
    lmrMinMove: searchLmrMinMove,
    lmrMaxReduction: searchLmrMaxReduction,
    nmpMinDepth: searchNmpMinDepth,
    nmpReduction: searchNmpReduction,
    iterativeDepthLimit: searchIterativeDepthLimit,
    ttMaxAge: 1,
    ttReuseScope: 'default',
    ttSearchPly: 0,
    exactRootLimit: 0,
    reportSearchProgress: noopSearchProgress
};

// 关闭 LMR 时把最小深度设成搜索到不了的值，热路径不用多判断一个开关。
const LMR_DISABLED_MIN_DEPTH = 0x7fffffff;

export const configureSearch = ({
    profile = false,
    metrics = false,
    lmrEnabled = true,
    lmrMinDepth = 3,
    lmrMinMove = 5,
    lmrMaxReduction = 2,
    nmpMinDepth = 3,
    nmpReduction = 2,
    iterativeDepthLimit = 12,
    ttMaxAge = 1,
    ttReuseScope = 'default',
    ply = 0,
    exactRootLimit = 0
} = {}) => {
    searchProfile = !!profile;
    collectSearchMetrics = !!metrics;
    searchLmrMinDepth = lmrEnabled ? Math.max(2, lmrMinDepth | 0) : LMR_DISABLED_MIN_DEPTH;
    searchLmrMinMove = Math.max(2, lmrMinMove | 0);
    searchLmrMaxReduction = Math.max(1, lmrMaxReduction | 0);
    searchNmpMinDepth = Math.max(2, nmpMinDepth | 0);
    searchNmpReduction = Math.max(1, nmpReduction | 0);
    searchIterativeDepthLimit = Math.max(1, iterativeDepthLimit | 0);
    searchContext.profile = searchProfile;
    searchContext.collectMetrics = collectSearchMetrics;
    searchContext.lmrMinDepth = searchLmrMinDepth;
    searchContext.lmrMinMove = searchLmrMinMove;
    searchContext.lmrMaxReduction = searchLmrMaxReduction;
    searchContext.nmpMinDepth = searchNmpMinDepth;
    searchContext.nmpReduction = searchNmpReduction;
    searchContext.iterativeDepthLimit = searchIterativeDepthLimit;
    searchContext.ttMaxAge = Math.max(1, ttMaxAge | 0);
    searchContext.ttReuseScope = ttReuseScope == null ? null : String(ttReuseScope);
    searchContext.ttSearchPly = Math.max(0, ply | 0);
    searchContext.exactRootLimit = Math.max(0, exactRootLimit | 0);
};
