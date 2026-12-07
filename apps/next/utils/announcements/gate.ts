import { NextResponse } from 'next/server'
import { auth } from '@/utils/auth'
import { ROLES } from '@my/app/provider/auth/auth-roles'
import { getEcclesiaByName } from '@/utils/dynamodb/locations'
import { checkEcclesiaEditPermission } from '@/utils/ecclesia-permissions'

export const noStore = { 'Cache-Control': 'no-store' }
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore })
const denied = () => NextResponse.json({ error: 'Permission denied' }, { status: 403, headers: noStore })

/** Signed-out / guests → 404; members who can't edit this ecclesia → "Permission denied". */
export async function gateEcclesiaEdit(
  params: Promise<{ name: string }>
): Promise<{ ok: true; ecclesia: string; email: string } | { ok: false; res: NextResponse }> {
  const session = await auth()
  const email = session?.user?.email
  const role = ((session?.user as any)?.role as string) || ROLES.GUEST
  if (!email || role === ROLES.GUEST || role === ROLES.DECEASED) return { ok: false, res: notFound() }

  const { name } = await params
  const record = await getEcclesiaByName(decodeURIComponent(name))
  if (!record) return { ok: false, res: notFound() }
  if (!(await checkEcclesiaEditPermission(email, role, record.name))) return { ok: false, res: denied() }
  return { ok: true, ecclesia: record.name, email }
}
