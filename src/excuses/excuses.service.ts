import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateExcuseDto } from './dto/create-excuse.dto';
import { Excuse } from './excuse.entity';

@Injectable()
export class ExcusesService {
  constructor(
    @InjectRepository(Excuse)
    private readonly excuses: Repository<Excuse>,
  ) {}

  findAll(): Promise<Excuse[]> {
    return this.excuses.find({ order: { id: 'ASC' } });
  }

  findRandom(): Promise<Excuse | null> {
    return this.excuses
      .createQueryBuilder('excuse')
      .orderBy('RANDOM()')
      .limit(1)
      .getOne();
  }

  create(dto: CreateExcuseDto): Promise<Excuse> {
    return this.excuses.save(this.excuses.create(dto));
  }

  async vote(id: number): Promise<Excuse> {
    const excuse = await this.excuses.findOneBy({ id });
    if (!excuse) {
      throw new NotFoundException(`Excuse ${id} introuvable`);
    }
    excuse.votes += 1;
    return this.excuses.save(excuse);
  }
}
