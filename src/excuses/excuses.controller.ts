import { Body, Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { CreateExcuseDto } from './dto/create-excuse.dto';
import { Excuse } from './excuse.entity';
import { ExcusesService } from './excuses.service';

@Controller('excuses')
export class ExcusesController {
  constructor(private readonly excusesService: ExcusesService) {}

  @Get()
  findAll(): Promise<Excuse[]> {
    return this.excusesService.findAll();
  }

  @Get('random')
  findRandom(): Promise<Excuse | null> {
    return this.excusesService.findRandom();
  }

  @Post()
  create(@Body() dto: CreateExcuseDto): Promise<Excuse> {
    return this.excusesService.create(dto);
  }

  @Post(':id/vote')
  vote(@Param('id', ParseIntPipe) id: number): Promise<Excuse> {
    return this.excusesService.vote(id);
  }
}
