import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {wordAddinManifest} from './word-addin-manifest.mjs';

test('checked-in manifest matches the generator and references correctly sized PNG icons', () => {
  assert.equal(readFileSync('apps/word-addin/manifest.xml', 'utf8'), wordAddinManifest());
  for (const [element, size] of [['IconUrl', 32], ['HighResolutionIconUrl', 64]]) {
    const url = new URL(wordAddinManifest().match(new RegExp(`<${element} DefaultValue="([^"]+)"`))[1]);
    const image = readFileSync(`apps/website/public${url.pathname}`);
    assert.deepEqual(image.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), `${element} must be PNG`);
    assert.equal(image.toString('ascii', 12, 16), 'IHDR');
    assert.equal(image.readUInt32BE(16), size, `${element} width`);
    assert.equal(image.readUInt32BE(20), size, `${element} height`);
  }
});

test('manifest restricts the host to Word and declares the APIs and write permission used by the task pane', () => {
  const xml = wordAddinManifest();
  assert.match(xml, /<Hosts><Host Name="Document"\/><\/Hosts>/);
  assert.match(xml, /<Set Name="WordApi" MinVersion="1.1"\/>/);
  assert.match(xml, /<Permissions>ReadWriteDocument<\/Permissions>/);
  assert.match(xml, /<Version>1\.0\.0\.0<\/Version>/);
  assert.match(xml, /<SourceLocation DefaultValue="https:\/\/localhost:3000\/en\/word\/taskpane"\/>/);
  assert.equal((xml.match(/<Id>/g) ?? []).length, 1);
});

test('all URLs switch together for a configured HTTPS origin while identity stays stable', () => {
  const xml = wordAddinManifest('https://WORD.example.test:8443/');
  assert.ok(!xml.includes('localhost'));
  assert.equal((xml.match(/https:\/\/word.example.test:8443/g) ?? []).length, 5);
  assert.equal(xml.match(/<Id>(.*?)<\/Id>/)[1], wordAddinManifest().match(/<Id>(.*?)<\/Id>/)[1]);
});

test('unsafe and non-origin inputs fail instead of silently changing the deployment URL', () => {
  for (const value of ['http://localhost:3000', 'javascript:alert(1)', 'https://user:secret@example.test', 'https://example.test/taskpane', 'https://example.test/?a=1&b=2', 'https://example.test/#fragment', 'https://example.test/\"/><Injected/>', 'not a url']) {
    assert.throws(() => wordAddinManifest(value), undefined, value);
  }
});
