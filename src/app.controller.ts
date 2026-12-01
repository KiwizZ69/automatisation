import { Controller, Get, Header } from '@nestjs/common';
import { HOMEPAGE_HTML } from './homepage';

@Controller()
export class AppController {
  @Get('health')
  health() {
    return { status: 'ok' };
  }

  @Get('version')
  version() {
    return {
      commit: process.env.GIT_SHA ?? 'local',
      builtAt: process.env.BUILD_DATE ?? null,
    };
  }

  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  index(): string {
    return HOMEPAGE_HTML;
  }
}
