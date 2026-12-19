'use strict';
// Git keeps its object files read-only, and Windows refuses to delete a read-only file, so a folder holding a git copy
// could not be cleared: Create stopped with "EPERM, Permission denied" on its .seed- folder (2026-12-19).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { removeTree } = require('../lib/remove-tree');

function gitLikeFolder() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-rmtree-'));
  const objects = path.join(root, '.git', 'objects', '1e');
  fs.mkdirSync(objects, { recursive: true });
  const object = path.join(objects, '28293db65fcb52eb3b16fcaf4385415c630db6');
  fs.writeFileSync(object, 'blob');
  fs.chmodSync(object, 0o444);
  fs.writeFileSync(path.join(root, 'workspace.json'), '{}');
  return root;
}

test('a folder with read-only git objects in it is removed whole', () => {
  const root = gitLikeFolder();
  removeTree(root);
  assert.equal(fs.existsSync(root), false);
});

test('a folder that is not there is nothing to do', () => {
  const gone = path.join(os.tmpdir(), `covort-rmtree-none-${process.pid}-${Date.now()}`);
  assert.doesNotThrow(() => removeTree(gone));
});

test('a link inside is removed as a link, and what it points at is left alone', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () => {
  const root = gitLikeFolder();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-rmtree-outside-'));
  const kept = path.join(outside, 'kept.txt');
  fs.writeFileSync(kept, 'mine');
  fs.chmodSync(kept, 0o444);
  fs.symlinkSync(outside, path.join(root, 'link'), 'dir');
  removeTree(root);
  assert.equal(fs.existsSync(root), false);
  assert.equal(fs.readFileSync(kept, 'utf8'), 'mine');
  assert.equal((fs.statSync(kept).mode & 0o200), 0, 'the file the link pointed at keeps its read-only mode');
  fs.chmodSync(kept, 0o666);
  fs.rmSync(outside, { recursive: true, force: true });
});

test('the seed and the sync use it for every folder they clear', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'lib', f), 'utf8');
  for (const f of ['ws-seed.js', 'git-sync.js']) {
    assert.match(read(f), /require\('\.\/remove-tree'\)/, f);
    assert.doesNotMatch(read(f), /rmSync\([^)]*recursive/, `${f} removes no folder with a bare rmSync`);
  }
});
