'use strict';
// Starts, then fails later: its promise rejects.
module.exports = async ctx => { ctx.order.push('40-rejects'); await null; throw new Error('later'); };
