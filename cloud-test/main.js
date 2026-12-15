'use strict';
// TEST ENTRY POINT — deployed only while scripts/check.mjs runs, then replaced by cloud/main.js.
// It loads the same helpdesk.js plus the client probe.
require('./helpdesk.js');
require('./clientProbe.js');
