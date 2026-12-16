import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { decryptJson, encryptJson, parseMasterKey } from '../src/crypto.js';

test('parseMasterKey validates 64-hex key length', () => {
  assert.throws(() => parseMasterKey(''), /64-character hex/);
  assert.throws(() => parseMasterKey('abcd'), /64-character hex/);

  const hex = crypto.randomBytes(32).toString('hex');
  const buf = parseMasterKey(hex);
  assert.equal(buf.length, 32);
});

test('encryptJson and decryptJson round-trip with unique IVs and user AAD isolation', () => {
  const masterKey = crypto.randomBytes(32);
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const payload = {
    task: 'Ship encrypted tracker',
    what_is_done: '- Schema\n- Auth',
    what_is_left: '- Verify UI',
  };

  const first = encryptJson(masterKey, userA, payload);
  const second = encryptJson(masterKey, userA, payload);

  assert.notEqual(first.iv.toString('hex'), second.iv.toString('hex'));
  assert.deepEqual(decryptJson(masterKey, userA, first.enc, first.iv, first.tag), payload);

  // Different user cannot decrypt
  assert.throws(() => decryptJson(masterKey, userB, first.enc, first.iv, first.tag));

  // Tampered ciphertext fails GCM auth tag verification
  const tampered = Buffer.from(first.enc);
  tampered[0] ^= 0xff;
  assert.throws(() => decryptJson(masterKey, userA, tampered, first.iv, first.tag));
});
