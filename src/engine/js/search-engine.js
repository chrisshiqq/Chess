import { configureSearch } from './search-config.js';
import { openingBook, runSearch, snapshotPerfStats } from './search.js';

/** @type {import('../core/search-types.ts').SearchEngine} */
export const search = (options, onProgress) => {
    configureSearch(options);
    openingBook.setEnabled(options.openingBookEnabled ?? true);
    const result = runSearch(options, onProgress);
    return {
        ...result,
        perf: options.metrics || options.profile ? snapshotPerfStats() : null
    };
};
