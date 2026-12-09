// page-safe
// Model picking (spec "Other": the main orb picks a new orb's model from a good-at line per model, only among the
// models that are connected; a proposed model arrives as a Needs you line with its cost). A Claude model is connected
// when Claude Code is there and an account for it is signed in and ready; a local one when Ollama runs and the
// model's tag is on disk. The picker loads this from /x/model-pick.js and finds it at window.AidinalModelPick; Node
// loads it with require.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalModelPick = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';
  const GOOD_AT_MAX = 120;
  const TEXT_MAX = 140;
  const DETAIL_MAX = 600;
  const DEDUPE_JOB = 120;
  const CLAUDE = 'claude';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const nameOf = m => str(m.name) || str(m.id) || 'This model';
  const yes = () => ({ connected: true, why: '' });
  const no = why => ({ connected: false, why });
  const sizeOf = m => (typeof m.size === 'number' && Number.isFinite(m.size) && m.size > 0 ? m.size : 0);

  // Text cut to n characters at a word, ending with a period.
  function clip(text, n) {
    const t = str(text).replace(/\s+/g, ' ').trim();
    if (t.length <= n) return t;
    const cut = t.slice(0, n - 1);
    const at = cut.lastIndexOf(' ');
    return `${(at > n / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/, '')}.`;
  }

  function claudeStatus(f) {
    if (isObj(f.tools) && !f.tools.claude) return no('Claude Code is not installed on this computer.');
    // Without account facts (a page served by an older shell), a Claude model counts while Claude Code is there.
    if (f.accounts === undefined || f.accounts === null) return yes();
    const mine = (Array.isArray(f.accounts) ? f.accounts : []).filter(a => isObj(a) && (!str(a.provider) || a.provider === CLAUDE));
    const signed = mine.filter(a => a.signedIn === true && a.on !== false);
    if (!signed.length) return no('No Claude account is signed in on this computer.');
    if (!signed.some(a => a.ready !== false)) return no('The signed-in Claude account needs one first start in Terminal.');
    return yes();
  }

  function localStatus(m, f) {
    const o = isObj(f.ollama) ? f.ollama : {};
    if (o.up !== true) return no('Ollama is not running, so the local models are off.');
    const disk = isObj(o.disk) ? o.disk : {};
    if (Object.prototype.hasOwnProperty.call(disk, str(m.model))) return yes();
    const size = sizeOf(m);
    return no(`${nameOf(m)} is not on this computer yet. ${size ? `It is a ${size} GB download.` : 'It has to be downloaded first.'}`);
  }

  /**
   * Whether one model can be used now, and why not in one sentence.
   * @param {object} model a models.json entry
   * @param {{accounts?: object[]|null, ollama?: object, tools?: object}} facts
   * @returns {{connected: boolean, why: string}}
   */
  function status(model, facts) {
    const m = isObj(model) ? model : {};
    const f = isObj(facts) ? facts : {};
    if (m.kind === CLAUDE) return claudeStatus(f);
    if (m.kind === 'local') return localStatus(m, f);
    return no(`Aidinal does not know how to run ${nameOf(m)}.`);
  }

  /**
   * The ids of the models that are connected now, in their order.
   * @param {{models: object[], accounts?: object[]|null, ollama?: object, tools?: object}} facts accounts as
   *   {id, provider, signedIn, ready}; ollama as {up, disk: {tag: GB}}; tools as {claude}
   * @returns {string[]}
   */
  function connected(facts) {
    const f = isObj(facts) ? facts : {};
    return (Array.isArray(f.models) ? f.models : []).filter(m => isObj(m) && str(m.id) && status(m, f).connected).map(m => m.id);
  }

  /**
   * What the main orb may pick from: only the connected models, each with what it is good at in 120 characters or
   * fewer, and its cost.
   * @param {object[]} models
   * @param {string[]} connectedIds
   * @returns {Array<{id: string, name: string, kind: string, goodAt: string, cost: string}>}
   */
  function pickList(models, connectedIds) {
    if (!Array.isArray(models) || !Array.isArray(connectedIds)) return [];
    return models.filter(m => isObj(m) && connectedIds.includes(m.id))
      .map(m => ({ id: m.id, name: nameOf(m), kind: str(m.kind), goodAt: clip(str(m.goodAt) || str(m.note), GOOD_AT_MAX), cost: str(m.cost) }));
  }

  function costWords(m, local, onDisk) {
    const size = sizeOf(m);
    if (!local) return { short: str(m.cost), long: str(m.cost) };
    if (onDisk) return { short: 'It is free on this computer and already downloaded.', long: `${str(m.cost)} It is downloaded already.`.trim() };
    const gb = size ? `${size} GB ` : '';
    return { short: `It is free on this computer after a ${gb}download.`, long: `${str(m.cost)} The ${gb}download starts only after you say Yes.`.trim() };
  }

  /**
   * A proposed new orb as a Needs you model line: its question and cost in the text (GB for a local model), the job
   * and the cost in full in the detail, and the job kept in data for Yes. Nothing is started or downloaded until then.
   * @param {object} model a models.json entry
   * @param {{job?: string, onDisk?: boolean}} [opts]
   * @returns {object|null}
   */
  function proposalLine(model, opts) {
    if (!isObj(model) || !str(model.id)) return null;
    const o = isObj(opts) ? opts : {};
    const local = model.kind === 'local';
    const name = nameOf(model);
    const ask = `Start ${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name} orb for this job?`;
    const cost = costWords(model, local, o.onDisk === true);
    const both = cost.short ? `${ask} ${cost.short}` : ask;
    const job = str(o.job).trim();
    const tail = cost.long ? `\n\n${clip(cost.long, DETAIL_MAX - 2)}` : '';
    const room = DETAIL_MAX - tail.length;
    const detail = job ? `${clip(job, room)}${tail}` : tail.trim();
    return {
      kind: 'model', orb: '', orbName: name, text: both.length <= TEXT_MAX ? both : ask, detail, buttons: ['yes', 'no'],
      data: { model: model.id, job, download: local && o.onDisk !== true, size: local ? sizeOf(model) : 0 },
      dedupe: `model|${model.id}|${job.slice(0, DEDUPE_JOB)}`,
    };
  }

  const PROPOSE_GOOD_AT = 70;

  /**
   * The models as the main orb's brief gives them with each message: first the connected ones, each with what it is
   * good at and its cost; then the local ones that need a download first, which it may only propose; then the ones
   * that cannot start now, with why. Each line names the model's id, the word open and propose take.
   * @param {Array<{id: string, name?: string, connected: boolean, download?: boolean, size?: number, goodAt?: string,
   *   note?: string, cost?: string, why?: string}>} list models with what the models part knows of each now
   * @returns {string[]}
   */
  function briefLines(list) {
    const all = (Array.isArray(list) ? list : []).filter(m => isObj(m) && str(m.id));
    const good = (m, n) => clip(str(m.goodAt) || str(m.note), n);
    const ready = all.filter(m => m.connected === true).map(m => `- ${m.id} (${nameOf(m)}), can start now: ${good(m, GOOD_AT_MAX)} ${str(m.cost)}`.trim());
    const later = all.filter(m => m.connected !== true && m.download === true)
      .map(m => `- ${m.id} (${nameOf(m)}), ${sizeOf(m) ? `a ${sizeOf(m)} GB download` : 'a download'} first, so propose it: ${good(m, PROPOSE_GOOD_AT)}`);
    const off = all.filter(m => m.connected !== true && m.download !== true).map(m => `- ${m.id} (${nameOf(m)}) cannot start now. ${str(m.why)}`.trim());
    return [...ready, ...later, ...off];
  }

  return Object.freeze({ connected, status, pickList, proposalLine, briefLines, GOOD_AT_MAX });
}));
