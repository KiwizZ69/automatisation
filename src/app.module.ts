import 'dotenv/config';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { join } from 'node:path';
import { AppController } from './app.controller';
import { ExcusesModule } from './excuses/excuses.module';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      autoLoadEntities: true,
      synchronize: false,
      migrationsRun: true,
      migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
    }),
    ExcusesModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
