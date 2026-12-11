// Single-process test entry used in sandboxed environments where node --test
// cannot spawn child processes. `node tests/run-all.js` runs every suite.
import './rules.test.js';
import './clock.test.js';
import './client-clock.test.js';
import './ai.test.js';
import './integration.test.js';
