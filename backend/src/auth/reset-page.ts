import type { INestApplication } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Response } from 'express';
export function registerResetPage(app: INestApplication) {
  app
    .getHttpAdapter()
    .get('/reset-password', (_request: unknown, res: Response) => {
      const nonce = randomBytes(18).toString('base64');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Security-Policy',
        `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      );
      res.send(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AIRANG 비밀번호 재설정</title>
<style nonce="${nonce}">body{font-family:system-ui,sans-serif;background:#f7f8f5;color:#23312b;margin:0;padding:24px}main{max-width:420px;margin:8vh auto;padding:28px;background:white;border-radius:20px}h1{font-size:24px}label,input,button{display:block;width:100%;box-sizing:border-box}label{margin-top:20px}input{font:inherit;padding:12px;border:1px solid #adb8ae;border-radius:8px;margin-top:8px}button{font:inherit;background:#30664a;color:white;border:0;border-radius:8px;padding:14px;margin-top:24px}button:disabled{opacity:.5}p{line-height:1.6}</style>
<main><h1>AIRANG 비밀번호 재설정</h1><p>새 비밀번호를 저장하면 기존 기기의 로그인이 모두 해제됩니다.</p><p>비밀번호는 8~128자로 입력해 주세요.</p><form id="reset"><label>새 비밀번호<input id="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label><label>새 비밀번호 확인<input id="confirm" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label><button id="submit">새 비밀번호 저장</button></form><p id="status" role="status" aria-live="polite"></p></main>
<script nonce="${nonce}">(()=>{const token=new URLSearchParams(location.hash.slice(1)).get('token')||'';history.replaceState(null,'',location.pathname);const form=document.getElementById('reset'),button=document.getElementById('submit'),status=document.getElementById('status'),password=document.getElementById('password'),confirmation=document.getElementById('confirm');if(!/^[A-Za-z0-9_-]{43}$/.test(token)){button.disabled=true;status.textContent='유효한 메일 링크로 다시 열어주세요.'}form.addEventListener('submit',async e=>{e.preventDefault();if(password.value!==confirmation.value){status.textContent='비밀번호 확인이 일치하지 않아요.';return}button.disabled=true;status.textContent='저장 중입니다.';try{const r=await fetch('/api/v1/auth/password-reset/confirm',{method:'POST',credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,password:password.value})});if(r.status===204){form.hidden=true;password.value='';confirmation.value='';status.textContent='비밀번호를 변경했습니다. AIRANG 앱에서 새 비밀번호로 로그인해주세요.'}else{status.textContent=r.status===400?'링크가 만료되었거나 이미 사용됐어요. 앱에서 다시 요청해주세요.':'지금은 재설정할 수 없어요. 잠시 후 다시 시도해주세요.';button.disabled=false}}catch{status.textContent='서버에 연결하지 못했어요. 다시 시도해주세요.';button.disabled=false}})})();</script></html>`);
    });
}
