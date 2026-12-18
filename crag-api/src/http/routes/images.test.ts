import { createHash } from 'node:crypto';
import { CRAG_IMAGE_FILE_PATTERN, MAX_CRAG_IMAGES } from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IMAGE_FIELD_NAME, MAX_IMAGE_BYTES } from '../../images/topoImages';
import { PNG_1X1, useApiServer } from '../../test/apiServer';
import type { ImageStorage } from '../../types';
import { createApp } from '../app';

describe('image routes', () => {
  const server = useApiServer();
  const { auth, storage, uploaded, write } = server;
  let db!: Db;
  let app!: Express;

  beforeAll(() => {
    db = server.db;
    app = server.app;
  });

  function isWebp(data: Buffer | undefined): boolean {
    return data?.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
  }

  it('stores a topo as WebP with a thumbnail, named by the hash of the upload', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });

    const res = await write()
      .post('/api/crags/roshka/images')
      .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'wall.jpg', contentType: 'image/jpeg' });

    const hash = createHash('sha256').update(PNG_1X1).digest('hex');
    const imageFile = `${hash}.webp`;
    const storagePath = `crags/roshka/topo-images/${imageFile}`;
    const thumbPath = `crags/roshka/topo-images/thumbs/${imageFile}`;
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ imageFile, storagePath });
    expect([...uploaded.keys()].sort()).toEqual([storagePath, thumbPath]);
    expect(isWebp(uploaded.get(storagePath))).toBe(true);
    expect(isWebp(uploaded.get(thumbPath))).toBe(true);

    const missingCrag = await write()
      .post('/api/crags/missing/images')
      .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'wall.png', contentType: 'image/png' });
    expect(missingCrag.status).toBe(404);

    const notImage = await write()
      .post('/api/crags/roshka/images')
      .attach(IMAGE_FIELD_NAME, Buffer.from('hello'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });
    expect(notImage.status).toBe(400);

    const unreadable = await write()
      .post('/api/crags/roshka/images')
      .attach(IMAGE_FIELD_NAME, Buffer.concat([PNG_1X1.subarray(0, 16), Buffer.alloc(32)]), {
        filename: 'broken.png',
        contentType: 'image/png',
      });
    expect(unreadable.status).toBe(400);
    expect([...uploaded.keys()]).toHaveLength(2);
  });

  it('keeps a JPEG topo that WebP would make larger, with a WebP thumbnail', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    // Random pixels as a low-quality JPEG with no metadata.
    const raw = Buffer.alloc(600 * 400 * 3);
    let seed = 1;
    for (let i = 0; i < raw.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      raw[i] = seed >> 23;
    }
    const jpeg = await sharp(raw, { raw: { width: 600, height: 400, channels: 3 } }).jpeg({ quality: 50 }).toBuffer();

    const res = await write()
      .post('/api/crags/roshka/images')
      .attach(IMAGE_FIELD_NAME, jpeg, { filename: 'wall.jpg', contentType: 'image/jpeg' });

    const hash = createHash('sha256').update(jpeg).digest('hex');
    const storagePath = `crags/roshka/topo-images/${hash}.jpg`;
    const thumbPath = `crags/roshka/topo-images/thumbs/${hash}.webp`;
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ imageFile: `${hash}.jpg`, storagePath });
    expect([...uploaded.keys()].sort()).toEqual([storagePath, thumbPath]);
    expect(uploaded.get(storagePath)?.equals(jpeg)).toBe(true);
    expect(isWebp(uploaded.get(thumbPath))).toBe(true);
  });

  it('returns 503 when image storage is not configured and 502 when upload fails', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });

    const noStorageApp = createApp(db, { auth });
    const unavailable = await write(noStorageApp)
      .post('/api/crags/roshka/images')
      .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'wall.png', contentType: 'image/png' });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.error).toBe('storage_unavailable');

    const failing: ImageStorage = {
      async uploadImage() {
        throw new Error('emulator down');
      },
    };
    const failingApp = createApp(db, { storage: failing, auth });
    const failed = await write(failingApp)
      .post('/api/crags/roshka/images')
      .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'wall.png', contentType: 'image/png' });
    expect(failed.status).toBe(502);
    expect(failed.body.error).toBe('storage_failed');
  });

  describe('gallery images', () => {
    const PHOTO_A = `${'a'.repeat(64)}.webp`;
    const PHOTO_B = `${'b'.repeat(64)}.webp`;

    it('stores a full WebP and a thumbnail under crags/{cragId}/images/', async () => {
      await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });

      const res = await write()
        .post('/api/crags/roshka/gallery')
        .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'view.jpg', contentType: 'image/jpeg' });

      expect(res.status).toBe(201);
      const { imageFile } = res.body as { imageFile: string };
      expect(imageFile).toMatch(CRAG_IMAGE_FILE_PATTERN);
      expect([...uploaded.keys()].sort()).toEqual([
        `crags/roshka/images/${imageFile}`,
        `crags/roshka/images/thumbs/${imageFile}`,
      ]);
      expect(isWebp(uploaded.get(`crags/roshka/images/${imageFile}`))).toBe(true);
      expect(isWebp(uploaded.get(`crags/roshka/images/thumbs/${imageFile}`))).toBe(true);
    });

    it('rejects a gallery upload that is not an image, too large, or for a missing crag', async () => {
      await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });

      const notImage = await write()
        .post('/api/crags/roshka/gallery')
        .attach(IMAGE_FIELD_NAME, Buffer.from('hello'), {
          filename: 'notes.txt',
          contentType: 'text/plain',
        });
      expect(notImage.status).toBe(400);

      const tooLarge = await write()
        .post('/api/crags/roshka/gallery')
        .attach(IMAGE_FIELD_NAME, Buffer.alloc(MAX_IMAGE_BYTES + 1), {
          filename: 'huge.jpg',
          contentType: 'image/jpeg',
        });
      expect(tooLarge.status).toBe(413);
      expect(tooLarge.body.error).toBe('payload_too_large');

      const missingCrag = await write()
        .post('/api/crags/missing/gallery')
        .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'view.png', contentType: 'image/png' });
      expect(missingCrag.status).toBe(404);
      expect(uploaded.size).toBe(0);
    });

    describe('on an extracted crag', () => {
      const authz = { Authorization: 'Bearer member-token' };
      const readOnlyBody = { error: 'read_only', message: 'An extracted crag is read-only' };

      function memberApp(uid: string) {
        return createApp(db, {
          storage,
          auth: {
            async verifyIdToken() {
              return { uid, email: `${uid}@example.com`, emailVerified: true, superadmin: false };
            },
          },
        });
      }

      beforeEach(async () => {
        await db.collection('crags').insertOne({
          _id: 'roshka',
          name: 'Roshka',
          source: 'external',
          protocolVersion: 1,
          description: [],
          trails: [],
          markers: [],
          version: 1,
          updatedAt: new Date(),
        });
        await db.collection('crag_members').insertMany([
          { cragId: 'roshka', userId: 'owner-user', role: 'owner' },
          { cragId: 'roshka', userId: 'admin-user', role: 'admin' },
        ]);
      });

      it('lets an owner or admin upload a gallery photo', async () => {
        const imageFiles: string[] = [];
        for (const uid of ['owner-user', 'admin-user']) {
          const res = await request(memberApp(uid))
            .post('/api/crags/roshka/gallery')
            .set(authz)
            .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'view.png', contentType: 'image/png' });
          expect(res.status).toBe(201);
          expect(res.body.imageFile).toMatch(CRAG_IMAGE_FILE_PATTERN);
          imageFiles.push(res.body.imageFile);
        }
        expect([...uploaded.keys()].sort()).toEqual(
          imageFiles
            .flatMap((imageFile) => [
              `crags/roshka/images/${imageFile}`,
              `crags/roshka/images/thumbs/${imageFile}`,
            ])
            .sort(),
        );
      });

      it('refuses a gallery upload from a signed-in user who is not a member', async () => {
        const res = await request(memberApp('stranger'))
          .post('/api/crags/roshka/gallery')
          .set(authz)
          .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'view.png', contentType: 'image/png' });
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'forbidden' });
        expect(uploaded.size).toBe(0);
      });

      it('saves an images-only PATCH from an admin, an owner, or a superadmin', async () => {
        const images = [{ imageFile: PHOTO_A, type: 'title' }];
        const byAdmin = await request(memberApp('admin-user'))
          .patch('/api/crags/roshka')
          .set(authz)
          .send({ version: 1, images });
        expect(byAdmin.status).toBe(200);
        expect(byAdmin.body).toMatchObject({ version: 2, images });

        const byOwner = await request(memberApp('owner-user'))
          .patch('/api/crags/roshka')
          .set(authz)
          .send({ version: 2, images: [...images, { imageFile: PHOTO_B }] });
        expect(byOwner.status).toBe(200);

        const bySuperadmin = await write().patch('/api/crags/roshka').send({ version: 3, images: [] });
        expect(bySuperadmin.status).toBe(200);
        expect(bySuperadmin.body.version).toBe(4);

        const catalog = await request(app).get('/api/crags');
        expect(catalog.body[0]).not.toHaveProperty('titleImage');
      });

      it.each([
        ['description', { description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }] }],
        ['trails', { trails: [] }],
        ['markers', { markers: [] }],
      ])('keeps %s read-only, even next to images', async (_field, extra) => {
        const res = await request(memberApp('owner-user'))
          .patch('/api/crags/roshka')
          .set(authz)
          .send({ version: 1, images: [{ imageFile: PHOTO_A }], ...extra });
        expect(res.status).toBe(403);
        expect(res.body).toEqual(readOnlyBody);
        const stored = await db.collection('crags').findOne({ _id: 'roshka' as never });
        expect(stored?.version).toBe(1);
        expect(stored).not.toHaveProperty('images');
      });

      it('refuses an images PATCH from a signed-in user who is not a member', async () => {
        const res = await request(memberApp('stranger'))
          .patch('/api/crags/roshka')
          .set(authz)
          .send({ version: 1, images: [{ imageFile: PHOTO_A }] });
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'forbidden' });
      });
    });

    it('returns 503 without image storage and 502 when Storage fails', async () => {
      await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });

      const unavailable = await write(createApp(db, { auth }))
        .post('/api/crags/roshka/gallery')
        .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'view.png', contentType: 'image/png' });
      expect(unavailable.status).toBe(503);

      const failing: ImageStorage = {
        async uploadImage() {
          throw new Error('emulator down');
        },
      };
      const failed = await write(createApp(db, { storage: failing, auth }))
        .post('/api/crags/roshka/gallery')
        .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'view.png', contentType: 'image/png' });
      expect(failed.status).toBe(502);
      expect(failed.body.error).toBe('storage_failed');
    });

    it('saves the gallery with a PATCH and puts the title image on the catalog', async () => {
      await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
      const images = [{ imageFile: PHOTO_A }, { imageFile: PHOTO_B, type: 'title' }];

      const patched = await write().patch('/api/crags/roshka').send({ version: 1, images });
      expect(patched.status).toBe(200);
      expect(patched.body).toMatchObject({ version: 2, images });

      const crag = await request(app).get('/api/crags/roshka');
      expect(crag.body.images).toEqual(images);
      const catalog = await request(app).get('/api/crags');
      expect(catalog.body[0].titleImage).toBe(PHOTO_B);

      const cleared = await write()
        .patch('/api/crags/roshka')
        .send({ version: 2, images: [{ imageFile: PHOTO_A }] });
      expect(cleared.status).toBe(200);
      const catalogWithoutTitle = await request(app).get('/api/crags');
      expect(catalogWithoutTitle.body[0]).not.toHaveProperty('titleImage');
    });

    it('leaves images out of the crag and its content hash when the gallery is empty', async () => {
      await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
      const before = await request(app).get('/api/crags/roshka');
      expect(before.body).not.toHaveProperty('images');

      await write().patch('/api/crags/roshka').send({ version: 1, images: [{ imageFile: PHOTO_A }] });
      const emptied = await write().patch('/api/crags/roshka').send({ version: 2, images: [] });
      expect(emptied.status).toBe(200);
      expect(emptied.body.images).toEqual([]);

      const after = await request(app).get('/api/crags/roshka');
      expect(after.body).not.toHaveProperty('images');
      expect(after.body.contentHash).toBe(before.body.contentHash);
    });

    it.each([
      ['a name that is not a gallery upload', [{ imageFile: '../topo-images/x.webp' }]],
      ['a topo-style name', [{ imageFile: `${'a'.repeat(64)}.jpg` }]],
      ['an unknown type', [{ imageFile: PHOTO_A, type: 'cover' }]],
      ['an unknown key', [{ imageFile: PHOTO_A, caption: 'Hi' }]],
      ['a repeated image', [{ imageFile: PHOTO_A }, { imageFile: PHOTO_A }]],
      [
        'two title images',
        [
          { imageFile: PHOTO_A, type: 'title' },
          { imageFile: PHOTO_B, type: 'title' },
        ],
      ],
      [
        'more images than allowed',
        Array.from({ length: MAX_CRAG_IMAGES + 1 }, (_, index) => ({
          imageFile: `${index.toString(16).padStart(64, '0')}.webp`,
        })),
      ],
    ])('rejects a gallery PATCH with %s', async (_label, images) => {
      await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
      const res = await write().patch('/api/crags/roshka').send({ version: 1, images });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_request');
      const stored = await db.collection('crags').findOne({ _id: 'roshka' as never });
      expect(stored?.version).toBe(1);
      expect(stored).not.toHaveProperty('images');
    });
  });
});
