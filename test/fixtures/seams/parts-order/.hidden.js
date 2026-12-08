'use strict';
// A hidden file is not a part.
module.exports = ctx => { ctx.order.push('hidden'); };
