import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiQuery } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { GoogleBrowserService } from './google-browser.service.js';
import { sendGoogleBrowserPage } from './google-browser.pages.js';
import {
  GoogleBrowserExchangeDto,
  GoogleBrowserStartDto,
} from './google-browser.dto.js';
@ApiTags('auth')
@Controller('auth/google/browser')
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 10, ttl: 60000 } })
export class GoogleBrowserController {
  constructor(
    @Inject(GoogleBrowserService)
    private readonly browser: GoogleBrowserService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}
  private async principal(req: Request) {
    const header = req.headers.authorization;
    if (!header) return undefined;
    return this.auth.authenticate(
      header.startsWith('Bearer ') ? header.slice(7) : '',
    );
  }
  @Post('start')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async start(@Body() input: GoogleBrowserStartDto, @Req() req: Request) {
    return this.browser.start(input, await this.principal(req));
  }
  @Get('callback')
  @ApiQuery({
    name: 'state',
    required: true,
    type: String,
    description:
      '서버가 Google 인증 URL에 넣은 OAuth state. 앱의 appState와 다릅니다.',
  })
  @ApiQuery({
    name: 'code',
    required: false,
    type: String,
    description:
      'Google authorization code. 오류 응답에서는 생략하며 앱에서 보내는 AIRANG 코드가 아닙니다.',
  })
  @ApiQuery({
    name: 'error',
    required: false,
    type: String,
    description: 'Google 취소·실패 식별자. 정상 인증에서는 생략합니다.',
  })
  @HttpCode(302)
  @Header('Cache-Control', 'no-store')
  async callback(@Req() req: Request, @Res() res: Response) {
    let location: string;
    try {
      location = await this.browser.callback(
        req.query as Record<string, unknown>,
      );
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      // The state was refused and it is a person's browser that is here, not
      // the app: answer with a page instead of the JSON error.
      return sendGoogleBrowserPage(res, 401, {
        heading: '로그인을 완료하지 못했어요',
        paragraphs: [
          '로그인 요청 시간이 지났거나 이미 처리된 요청이에요. AIRANG 앱으로 돌아가 Google 로그인을 다시 시작해 주세요.',
          '이 페이지에는 로그인 코드나 계정 정보를 표시하지 않습니다.',
        ],
        back: this.browser.appReturnUrl,
      });
    }
    res.redirect(302, location);
  }
  @Post('exchange')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async exchange(@Body() input: GoogleBrowserExchangeDto, @Req() req: Request) {
    return this.browser.exchange(input, await this.principal(req));
  }
}
