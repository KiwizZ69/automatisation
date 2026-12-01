import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Excuse } from './excuse.entity';
import { ExcusesController } from './excuses.controller';
import { ExcusesService } from './excuses.service';

@Module({
  imports: [TypeOrmModule.forFeature([Excuse])],
  controllers: [ExcusesController],
  providers: [ExcusesService],
})
export class ExcusesModule {}
