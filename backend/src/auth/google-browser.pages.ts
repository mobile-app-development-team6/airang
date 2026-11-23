import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Express, Response } from 'express';
import { readGoogleBrowserSettings } from './google-browser.settings.js';
const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
/**
 * A page for the person's browser during Google sign-in. It has fixed text
 * only: nothing from the request, no code and no account detail, no script,
 * form or outside resource. `back` is the configured app return address.
 */
export function sendGoogleBrowserPage(
  res: Response,
  status: number,
  page: { heading: string; paragraphs: string[]; back?: string },
) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  const body = [
    `<h1>${escape(page.heading)}</h1>`,
    ...page.paragraphs.map((text) => `<p>${escape(text)}</p>`),
    ...(page.back
      ? [`<p><a href="${escape(page.back)}">AIRANG 앱으로 돌아가기</a></p>`]
      : []),
  ].join('');
  res
    .status(status)
    .type('html')
    .send(
      `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AIRANG 로그인</title><style>body{font-family:system-ui;max-width:36rem;margin:12vh auto;padding:24px;line-height:1.7}</style>${body}</html>`,
    );
}
export function registerGoogleBrowserPages(app: INestApplication) {
  const settings = readGoogleBrowserSettings(app.get(ConfigService));
  const server = app.getHttpAdapter().getInstance() as Express;
  server.get('/.well-known/assetlinks.json', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(
      settings.fingerprints.length && settings.returnUrl
        ? [
            {
              relation: ['delegate_permission/common.handle_all_urls'],
              target: {
                namespace: 'android_app',
                package_name: settings.packageName,
                sha256_cert_fingerprints: settings.fingerprints,
              },
            },
          ]
        : [],
    );
  });
  server.get('/auth/google/return', (_req, res) => {
    sendGoogleBrowserPage(res, 200, {
      heading: 'AIRANG으로 돌아가기',
      paragraphs: [
        '앱이 자동으로 열리지 않았다면 AIRANG 앱의 지원 링크 열기 설정과 설치된 앱 버전을 확인한 뒤 로그인을 다시 시작해 주세요.',
        '이 페이지에는 로그인 코드나 계정 정보를 표시하지 않습니다.',
      ],
    });
  });
}
