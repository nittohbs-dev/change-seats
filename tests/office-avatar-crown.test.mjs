// SEAT_IG_THREE_DIR は撮影テストと共通。node --test tests/office-avatar-crown.test.mjs
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { AVATARS, COSTUMES, buildAvatar, createAvatarPool } from '../web/office-avatar.js';

const dir = process.env.SEAT_IG_THREE_DIR || join(import.meta.dirname, '../tools/node_modules/three');
const file = existsSync(join(dir, 'three.module.js')) ? 'three.module.js' : 'build/three.module.js';
const skip = !process.env.SEAT_IG_THREE_DIR && !existsSync(join(dir, file));
const three = () => import(pathToFileURL(join(dir, file)));

test('着せ替えと怪獣戦の玩具では、王冠を頭に付けて名札の下に収める', { skip }, async () => {
  const THREE = await three();
  for (const { id } of AVATARS) for (const { id: costume } of COSTUMES) {
    const f = buildAvatar(THREE, 1, costume, id, true);
    const crown = f.root.getObjectByName('crown');
    assert.equal(crown.parent, f.torso);
    const bounds = new THREE.Box3().setFromObject(crown);
    assert.ok(bounds.min.y > (costume === 'chef' && id !== 'ren' ? 1 : 0.74));
    assert.ok(bounds.max.y < f.top - 0.1);
  }
});

test('同じ姿・服の分身が同席しても王冠は1つで、本人の退席後に残らない', { skip }, async () => {
  const THREE = await three();
  const pool = createAvatarPool(THREE, 3, new THREE.Scene(), 2);
  for (const { id } of AVATARS) {
    const a = pool.make('suit', id), b = pool.make('suit', id, true);
    const crown = b.root.getObjectByName('crown');
    assert.equal(a.root.getObjectByName('crown'), undefined);
    assert.equal(pool.make('suit', id, false).root.getObjectByName('crown'), undefined);
    pool.sync([a, b]);
    assert.ok(crown.children.length);
    for (const part of crown.children) assert.equal(part.batch.count, 1);
    pool.sync([a]);
    for (const part of crown.children) assert.equal(part.batch.visible, false);
  }
});
