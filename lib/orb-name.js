'use strict';
// Names an orb as project, then the current idea ("Restomo: room quantities"), and says when the
// name should change as the work moves on. Pure.
const { isReply, firstSentence, taskIdea } = require('./short-reply.js');

const MAX = 48;
const FALLBACK = 'New orb';
const SMALL_WORDS = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'into', 'for', 'with', 'on', 'in', 'at', 'by', 'from', 'then']);

const str = v => (typeof v === 'string' ? v.trim() : '');
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);

// 'price-book' becomes 'Price book', 'restomo' becomes 'Restomo'.
function label(raw) {
  return upperFirst(str(raw).replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim());
}

function headOf(project, area) {
  if (str(project)) return label(project);
  return label(str(area).split('/').filter(Boolean).pop());
}

// The first sentence of a title, or what a task asks without the reply words it starts with (lib/short-reply.js
// taskIdea), without markdown or end marks.
const ideaOf = (title, task) => (str(title) ? firstSentence(title) : taskIdea(task));

// "Room quantities" becomes "room quantities" after the project; "API keys" stays as it is.
function lowerFirst(idea) {
  return /^[A-Z][a-z]/.test(idea) ? idea[0].toLowerCase() + idea.slice(1) : idea;
}

function trimSmallWords(text) {
  const words = text.split(' ');
  while (words.length > 1 && SMALL_WORDS.has(words[words.length - 1].toLowerCase())) words.pop();
  return words.join(' ');
}

// Cuts at a word boundary to fit the room left, and never ends a cut on a small word.
function fit(text, room) {
  if (room <= 0) return '';
  if (text.length <= room) return text;
  let out = '';
  for (const word of text.split(' ')) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > room) break;
    out = next;
  }
  return out ? trimSmallWords(out) : text.slice(0, room);
}

function modelLabel(model) {
  if (model && typeof model === 'object') return label(model.name || model.id);
  return label(model);
}

function nameFor({ project, area, title, task, model } = {}) {
  const head = headOf(project, area).slice(0, MAX);
  const idea = ideaOf(title, task);
  if (head && idea) {
    const cut = fit(lowerFirst(idea), MAX - head.length - 2);
    return cut ? `${head}: ${cut}` : head;
  }
  if (idea) return upperFirst(fit(idea, MAX));
  return head || modelLabel(model).slice(0, MAX) || FALLBACK;
}

// prev and next hold {project, area, title, task}. A new prompt, title or project renames the orb
// when it gives a different name; a new area alone does not, and nor does a reply (lib/short-reply.js) to an orb that
// already has a task. An orb's first prompt names it, however short.
function shouldRename(prev, next) {
  const n = next || {};
  if (!prev) return Boolean(str(n.title) || str(n.task) || str(n.project));
  const isNew = k => str(n[k]) && str(n[k]) !== str(prev[k]) && !(k === 'task' && str(prev.task) && isReply(n[k]));
  return ['title', 'task', 'project'].some(isNew) && nameFor(n) !== nameFor(prev);
}

module.exports = { nameFor, shouldRename, isReply, MAX };
