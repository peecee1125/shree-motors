import { test } from 'node:test';
import assert from 'node:assert/strict';
import { html, raw } from '../src/html.js';

test('html escapes values by default and nests without double-escaping', () => {
  const name = '<img src=x onerror=alert(1)>"&\'';
  const inner = html`<b>${name}</b>`;
  assert.equal(String(html`<p title="${name}">${inner}</p>`),
    '<p title="&lt;img src=x onerror=alert(1)&gt;&quot;&amp;&#39;"><b>&lt;img src=x onerror=alert(1)&gt;&quot;&amp;&#39;</b></p>');
});

test('html joins lists, skips empty values, and keeps raw() as is', () => {
  assert.equal(String(html`<ul>${['a', '<b>'].map((x) => html`<li>${x}</li>`)}</ul>`), '<ul><li>a</li><li>&lt;b&gt;</li></ul>');
  assert.equal(String(html`[${null}${undefined}${false}${0}]`), '[0]');
  assert.equal(String(html`${raw('<br>')}`), '<br>');
});
