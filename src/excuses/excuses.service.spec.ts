import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Excuse } from './excuse.entity';
import { ExcusesService } from './excuses.service';

describe('ExcusesService', () => {
  let service: ExcusesService;
  let excuses: {
    find: jest.Mock;
    findOneBy: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    createQueryBuilder: jest.Mock;
  };

  beforeEach(async () => {
    excuses = {
      find: jest.fn(),
      findOneBy: jest.fn(),
      create: jest.fn((entity: Partial<Excuse>) => entity),
      save: jest.fn((entity: Excuse) => Promise.resolve(entity)),
      createQueryBuilder: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExcusesService,
        { provide: getRepositoryToken(Excuse), useValue: excuses },
      ],
    }).compile();

    service = module.get(ExcusesService);
  });

  it('liste les excuses', async () => {
    const all = [{ id: 1, text: 'a', votes: 0 }];
    excuses.find.mockResolvedValue(all);

    await expect(service.findAll()).resolves.toBe(all);
    expect(excuses.find).toHaveBeenCalledWith({ order: { id: 'ASC' } });
  });

  it('crée une excuse', async () => {
    const created = { id: 1, text: 'ça marche sur ma machine', votes: 0 };
    excuses.create.mockReturnValue(created);
    excuses.save.mockResolvedValue(created);

    await expect(service.create({ text: created.text })).resolves.toBe(created);
    expect(excuses.save).toHaveBeenCalledWith(created);
  });

  it('incrémente les votes de exactement 1', async () => {
    const excuse = { id: 1, text: 'a', votes: 2 } as Excuse;
    excuses.findOneBy.mockResolvedValue(excuse);
    excuses.save.mockImplementation((entity: Excuse) => Promise.resolve(entity));

    const result = await service.vote(1);

    expect(excuses.findOneBy).toHaveBeenCalledWith({ id: 1 });
    expect(result.votes).toBe(3);
    expect(excuses.save).toHaveBeenCalledWith(
      expect.objectContaining({ votes: 3 }),
    );
  });

  it('lève une 404 quand l’excuse n’existe pas', async () => {
    excuses.findOneBy.mockResolvedValue(null);

    await expect(service.vote(42)).rejects.toBeInstanceOf(NotFoundException);
    expect(excuses.save).not.toHaveBeenCalled();
  });
});
