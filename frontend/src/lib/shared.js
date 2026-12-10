// The query/transport boundary and the availability engine are shared UMD
// sources in static/. vite.config.js adapts them to ES modules at import time.
import reliability from '../../../static/reliability.js';
import engine from '../../../static/engine.js';

/** @type {any} */
export const R = reliability;
/** @type {any} */
export const Engine = engine;
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
