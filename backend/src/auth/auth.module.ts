import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController, UsersController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AuthGuard } from './auth.guard.js';
import { PoliciesService } from './policies.service.js';
import { RecoveryService } from './recovery.service.js';
import { GoogleTokenVerifier, GOOGLE_IDENTITY } from './google.identity.js';
import { ResendResetMailer, RESET_MAILER } from './reset.mailer.js';
import { IdentityController } from './identity.controller.js';
@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 20 }])],
  controllers: [AuthController, UsersController, IdentityController],
  providers: [
    AuthService,
    AuthGuard,
    PoliciesService,
    RecoveryService,
    { provide: GOOGLE_IDENTITY, useClass: GoogleTokenVerifier },
    { provide: RESET_MAILER, useClass: ResendResetMailer },
  ],
  exports: [AuthService, AuthGuard],
})
export class AuthModule {}
