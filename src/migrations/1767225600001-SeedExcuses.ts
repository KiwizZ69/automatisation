import { MigrationInterface, QueryRunner } from 'typeorm';

const EXCUSES = [
  'Ça marche sur ma machine',
  'C’est un problème de cache',
  'Le stagiaire a poussé un vendredi',
  'C’est la base de données qui déconne',
  'Il manque une parenthèse quelque part',
  'Le serveur a redémarré, je ne sais pas pourquoi',
  'C’est un cas limite qui n’arrive jamais',
  'La spec n’était pas claire',
  'Ça marchait hier soir',
  'Le build passait avant ma modification',
  'C’est un faux positif du linter',
  'Le framework a un bug connu',
  'J’ai pas testé en local, promis',
  'C’est un problème de fuseau horaire',
  'La CI est rouge depuis ce matin, c’est pas moi',
  'Il y a un TODO dans le code depuis 2019',
  'C’est la staging qui n’est pas à jour',
  'Le DNS n’est pas encore propagé',
  'Mon VPN a coupé pendant le déploiement',
  'C’est un edge case, on verra plus tard',
];

export class SeedExcuses1767225600001 implements MigrationInterface {
  name = 'SeedExcuses1767225600001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const placeholders = EXCUSES.map((_, index) => `($${index + 1})`).join(', ');
    await queryRunner.query(
      `INSERT INTO "excuses" ("text") VALUES ${placeholders}`,
      EXCUSES,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "excuses" WHERE "text" = ANY($1)`, [
      EXCUSES,
    ]);
  }
}
