import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateExcusesTable1767225600000 implements MigrationInterface {
  name = 'CreateExcusesTable1767225600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "excuses" (
        "id" SERIAL PRIMARY KEY,
        "text" TEXT NOT NULL,
        "votes" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "excuses"`);
  }
}
