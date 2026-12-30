import { asc, eq } from "drizzle-orm"
import { db } from "../db"
import { member, organization, user } from "../db/schema"

const LOCAL_USER_ID = "openwrite-local-user"
const LOCAL_ORGANIZATION_ID = "openwrite-local-workspace"

export interface LocalIdentity {
  activeOrganization: {
    id: string
    name: string
    slug: string
  }
  session: {
    id: string
    userId: string
  }
  user: {
    id: string
    email: string
    name: string
  }
}

async function findExistingIdentity(): Promise<LocalIdentity | undefined> {
  const existing = await db
    .select({
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userEmail: user.email,
      userId: user.id,
      userName: user.name,
    })
    .from(member)
    .innerJoin(user, eq(member.userId, user.id))
    .innerJoin(organization, eq(member.organizationId, organization.id))
    .orderBy(asc(member.createdAt))
    .limit(1)
    .get()

  if (!existing) {
    return
  }

  return {
    activeOrganization: {
      id: existing.organizationId,
      name: existing.organizationName,
      slug: existing.organizationSlug,
    },
    session: {
      id: "openwrite-local-session",
      userId: existing.userId,
    },
    user: {
      id: existing.userId,
      email: existing.userEmail,
      name: existing.userName,
    },
  }
}

/**
 * OpenWrite is a local desktop writing tool. Keep the existing database owner
 * when upgrading from the account-based build, otherwise create one stable
 * local owner and workspace. This preserves all old projects without asking
 * the writer to sign in again.
 */
export async function getLocalIdentity(): Promise<LocalIdentity> {
  const existing = await findExistingIdentity()
  if (existing) {
    return existing
  }

  const timestamp = new Date()
  await db
    .insert(user)
    .values({
      createdAt: timestamp,
      email: "local@openwrite.invalid",
      emailVerified: true,
      id: LOCAL_USER_ID,
      name: "本地创作者",
      updatedAt: timestamp,
    })
    .onConflictDoNothing()
  await db
    .insert(organization)
    .values({
      createdAt: timestamp,
      id: LOCAL_ORGANIZATION_ID,
      name: "我的本地工作区",
      slug: LOCAL_ORGANIZATION_ID,
      updatedAt: timestamp,
    })
    .onConflictDoNothing()
  await db
    .insert(member)
    .values({
      createdAt: timestamp,
      id: "openwrite-local-membership",
      organizationId: LOCAL_ORGANIZATION_ID,
      role: "owner",
      userId: LOCAL_USER_ID,
    })
    .onConflictDoNothing()

  const created = await findExistingIdentity()
  if (!created) {
    throw new Error("无法初始化本地工作区")
  }
  return created
}
