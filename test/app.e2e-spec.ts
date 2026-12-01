import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { Excuse } from './../src/excuses/excuse.entity';

describe('Excuses-as-a-Service (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health répond ok sans toucher à la base', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('GET /excuses renvoie la liste', async () => {
    const res = await request(app.getHttpServer()).get('/excuses').expect(200);
    const body = res.body as Excuse[];
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
  });

  it('POST /excuses crée une excuse', async () => {
    const text = 'Le déploiement est passé du premier coup';
    const res = await request(app.getHttpServer())
      .post('/excuses')
      .send({ text })
      .expect(201);
    const body = res.body as Excuse;

    expect(body.id).toBeDefined();
    expect(body.text).toBe(text);
    expect(body.votes).toBe(0);
  });

  it('POST /excuses refuse un texte vide', () => {
    return request(app.getHttpServer())
      .post('/excuses')
      .send({ text: '' })
      .expect(400);
  });

  it('POST /excuses/:id/vote incrémente les votes', async () => {
    const created = await request(app.getHttpServer())
      .post('/excuses')
      .send({ text: 'Une excuse à voter' })
      .expect(201);
    const createdBody = created.body as Excuse;

    const res = await request(app.getHttpServer())
      .post(`/excuses/${createdBody.id}/vote`)
      .expect(201);
    const body = res.body as Excuse;

    expect(body.votes).toBe(1);
  });
});
