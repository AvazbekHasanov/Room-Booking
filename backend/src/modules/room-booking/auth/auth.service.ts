import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { IDatabase } from 'pg-promise';
import * as bcrypt from 'bcrypt';
import { AuthRepository } from './auth.repository';
import { LoginDto, RegisterDto } from './auth.dto';
import { AuthUser, ROOM_PERMISSIONS } from '../permissions';

const BCRYPT_ROUNDS = 12;

@Injectable()
export class AuthService {
  private readonly dummyHash = bcrypt.hashSync('room-booking-dummy', BCRYPT_ROUNDS);

  constructor(
    @Inject('PG_DB') private readonly db: IDatabase<any>,
    private readonly authRepository: AuthRepository,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    this.assertPersonName(dto.firstName, 'First name');
    this.assertPersonName(dto.lastName, 'Last name');
    this.assertPassword(dto.password);
    if (dto.password !== dto.passwordConfirmation) {
      throw new BadRequestException('Password confirmation does not match');
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const userId = await this.db.tx(async (t) => {
      await t.one(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint) AS locked`, [
        `auth-user:${dto.email}`,
      ]);
      const existing = await this.authRepository.findByEmail(dto.email, t);
      if (existing) {
        throw new ConflictException('An account with this email already exists');
      }
      return this.authRepository.insertUser(
        {
          firstName: dto.firstName,
          lastName: dto.lastName,
          email: dto.email,
          passwordHash,
          userType: 'STAFF',
        },
        t,
      );
    });

    const user = await this.authRepository.findAuthUser(userId);
    return this.issueSession(user);
  }

  async login(dto: LoginDto) {
    const row = await this.authRepository.findByEmail(dto.email);
    const hash = row?.password || this.dummyHash;
    const matches = await bcrypt.compare(dto.password, hash);
    if (!row || !matches) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (row.state !== 1) {
      throw new ForbiddenException('This account is deactivated');
    }
    const user = await this.authRepository.findAuthUser(Number(row.id));
    return this.issueSession(user);
  }

  async me(user: AuthUser) {
    const fresh = await this.authRepository.findAuthUser(user.id);
    if (!fresh || fresh.state !== 1) {
      throw new UnauthorizedException('Account is inactive or no longer exists');
    }
    return this.present(fresh);
  }

  present(user: AuthUser) {
    const permissions =
      user.userType === 'ADMIN'
        ? ROOM_PERMISSIONS.map((item) => item.code)
        : user.permissions;
    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      userType: user.userType,
      state: user.state,
      permissions,
    };
  }

  private issueSession(user: AuthUser | null) {
    if (!user) {
      throw new UnauthorizedException('Account is inactive or no longer exists');
    }
    const accessToken = this.jwtService.sign(
      { id: user.id },
      { subject: String(user.id), expiresIn: '12h' },
    );
    return {
      accessToken,
      expiresIn: '12h',
      user: this.present(user),
    };
  }

  private assertPassword(password: string) {
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      throw new BadRequestException(
        'Password must include at least one letter and one number',
      );
    }
  }

  private assertPersonName(value: string, label: string) {
    if (/[\u0000-\u001F]/.test(value)) {
      throw new BadRequestException(`${label} contains invalid characters`);
    }
  }
}
