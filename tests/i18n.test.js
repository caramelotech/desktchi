import test from 'node:test';
import assert from 'node:assert/strict';
import { keys, resolveLang, t } from '../src/i18n.js';

test('every text exists in English and Portuguese', () => {
  assert.deepEqual([...keys('pt')].sort(), [...keys('en')].sort());
});

test('"auto" follows the system language', () => {
  assert.equal(resolveLang('auto', 'pt-BR'), 'pt');
  assert.equal(resolveLang('auto', 'pt-PT'), 'pt');
  assert.equal(resolveLang('auto', 'en-US'), 'en');
  assert.equal(resolveLang('auto', 'es-ES'), 'en');
  assert.equal(resolveLang('pt', 'en-US'), 'pt');
  assert.equal(resolveLang(undefined, undefined), 'en');
});

test('fills values, counts and the pet variant', () => {
  assert.equal(t('pt', 'meeting.soon', { mins: 5, title: 'Daily' }), 'Reunião em 5 min: Daily');
  assert.equal(t('en', 'help.left', { n: 1 }), 'Today: 1 more meeting.');
  assert.equal(t('en', 'help.left', { n: 3 }), 'Today: 3 more meetings.');
  assert.equal(t('pt', 'egg.new', {}, 'caramelo'), 'Um filhote novo, dormindo!');
  assert.equal(t('pt', 'egg.first', {}, 'caramelo'), t('pt', 'egg.first'), 'falls back to the common text');
  assert.equal(t('xx', 'ok'), 'OK', 'unknown language falls back to English');
});

test('text from a meeting cannot inject a placeholder', () => {
  assert.equal(t('en', 'notes.ask', { title: '{title} {mins}' }), 'Take notes of “{title} {mins}”?');
});
