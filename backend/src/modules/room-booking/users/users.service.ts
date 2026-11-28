import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IDatabase } from 'pg-promise';
import { AuthUser } from '../permissions';
import { UsersRepository } from './users.repository';
import { AssignPermissionDto, UpdateUserStateDto, UserListQueryDto } from './users.dto';

@Injectable()
export class UsersService {
  constructor(
    @Inject('PG_DB') private readonly db: IDatabase<any>,
    private readonly usersRepository: UsersRepository,
  ) {}

  list(query: UserListQueryDto) {
    return this.usersRepository.list({
      search: query.search?.trim() || undefined,
      state: query.state,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
    });
  }

  async get(id: number) {
    const user = await this.usersRepository.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  permissions() {
    return this.usersRepository.listPermissionCatalog();
  }

  async userPermissions(id: number) {
    const user = await this.get(id);
    return user.permissions;
  }

  async updateState(id: number, dto: UpdateUserStateDto, actor: AuthUser) {
    this.assertCanEdit(actor, id);
    return this.db.tx(async (t) => {
      const current = await t.oneOrNone(
        `
          SELECT id, user_type AS "userType", state
          FROM auth_users
          WHERE id = $1
          FOR UPDATE
        `,
        [id],
      );
      if (!current) throw new NotFoundException('User not found');
      if (
        dto.state === 0 &&
        current.userType === 'ADMIN' &&
        (await this.usersRepository.countOtherActiveAdmins(id, t)) === 0
      ) {
        throw new BadRequestException('The last active administrator cannot be deactivated');
      }
      await this.usersRepository.updateState(id, dto.state, actor.id, t);
    });
    return this.usersRepository.findById(id);
  }

  async assignPermission(id: number, dto: AssignPermissionDto, actor: AuthUser) {
    this.assertCanEdit(actor, id);
    const permission = await this.usersRepository.findPermission(dto.permissionId);
    if (!permission) throw new NotFoundException('Permission not found');
    const user = await this.usersRepository.findById(id);
    if (!user) throw new NotFoundException('User not found');

    try {
      await this.db.tx(async (t) => {
        await t.one(`SELECT id FROM auth_users WHERE id = $1 FOR UPDATE`, [id]);
        await this.usersRepository.assignPermission(
          id,
          dto.permissionId,
          actor.id,
          t,
        );
      });
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new ConflictException('This permission is already assigned');
      }
      throw error;
    }
    return this.userPermissions(id);
  }

  async removePermission(id: number, permissionId: string, actor: AuthUser) {
    this.assertCanEdit(actor, id);
    const user = await this.usersRepository.findById(id);
    if (!user) throw new NotFoundException('User not found');
    const removed = await this.usersRepository.removePermission(
      id,
      permissionId,
      actor.id,
    );
    if (!removed) throw new NotFoundException('Permission assignment not found');
    return this.userPermissions(id);
  }

  private assertCanEdit(actor: AuthUser, targetId: number) {
    if (actor.userType !== 'ADMIN' && actor.id === targetId) {
      throw new ForbiddenException('You cannot change your own account');
    }
  }
}
