'use strict';
const { kvs } = require('@forge/kvs');
const { normalizeConfig } = require('./engine');

const keyFor = (projectKey) => `config:${String(projectKey || 'global').toUpperCase()}`;

async function getConfig(projectKey) {
  let stored = null;
  try {
    stored = (await kvs.get(keyFor(projectKey))) || (await kvs.get(keyFor('global')));
  } catch (e) {
    stored = null;
  }
  return normalizeConfig(stored || {});
}

async function saveConfig(projectKey, cfg) {
  const clean = normalizeConfig(cfg);
  await kvs.set(keyFor(projectKey), clean);
  return clean;
}

async function getState(key) {
  try { return await kvs.get(`state:${key}`); } catch (e) { return null; }
}
async function setState(key, value) {
  await kvs.set(`state:${key}`, value);
}

module.exports = { getConfig, saveConfig, getState, setState };
