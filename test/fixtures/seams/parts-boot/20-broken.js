'use strict';
// A part that fails when it starts. The parts after it still start.
module.exports = () => { throw new Error('the broken part'); };
