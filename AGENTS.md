# AGENTS.md

This file provides guidance to coding agents (Claude Code, Codex and others) when working with code in this repository. It is the only project instructions file: do not add a CLAUDE.md, which would make Claude Code ignore this one.

## Working Process & WIP Hygiene

Solo project, prone to emergency-driven context switches (a newsletter that must go
out, a prod bug) that leave features half-built and forgotten. To keep work
recoverable, **every non-trivial piece gets three things, created up front:**

1. **A branch** — `feat/…`, `fix/…`, or `docs/…`. Never build on `main`.
2. **A GitHub issue** — the durable home for scope + status. Label it **`wip`**
   while a branch exists but isn't merged.
3. **A card on the project board** (`github.com/users/keneasson/projects/2`) in the
   **In-flight WIP** lane.

**One PR per class, never stacked.** One PR covers a *class* of work (a feature
area or one kind of bug), not a single change: related fixes found along the way
go into the open PR for that class. New work branches from `main`; never build a
PR on top of an unmerged PR (squash-merges then show false conflicts, and every
PR is another approval round).

**Emergencies get the same treatment, fast** — branch + a one-line `wip` issue even
for a 20-minute fix, so both the interruption and the interrupted work stay tracked.

**Release flow (owner, 2026-11-29): staging first, then promote.**
- Every PR targets **`staging`** (the repo's default branch). Merging deploys it to
  `https://staging.tee-admin.com` (scrambled staging tables, test sign-in, emails off).
- Check it there, as the test personas only (never a real account). **How: the
  `qa-staging` skill** (`.claude/skills/qa-staging/SKILL.md`): sign-in, API checks,
  phone-size screenshots, seeding. Agents merge their own PRs to staging without asking,
  then test there; promoting to production needs the owner's yes.
- **Production = `main`, and only the "Promote to production" workflow can update it**
  (Actions tab → Promote to production → Run). It fast-forwards `main` to a commit
  already on `staging` and tags it `release-YYYY-MM-DD.N`; Vercel then deploys `main`.
  Rulesets block every other push or merge to `main` and to `release-*` tags.
- Promoting takes everything on staging up to that commit, so unfinished work must be
  behind a feature flag. Emergencies use the same path, just quickly.
- Never open a PR against `main`; never push to `staging` directly (PRs only).
- Roll back by redeploying the previous `release-*` tag's production deployment in Vercel.

**"Cleanup WIP" (a command the user may give):** run `gh issue list --label wip`
and `git branch -a`; for each in-flight branch **push any local-only commits first
(preserve before touching)**, summarize done-vs-left, and recommend resume / finish /
merge / close. Reconcile branches ↔ issues ↔ board. Never stash/checkout/reset over
uncommitted changes you did not make.

**Where things live:** *expected behaviour* (what a feature must do, who can do
what) → `docs/behavior/` (see ADR-0007); durable *decisions* (what a term means,
how a model works) → `docs/adr/` (see `docs/adr/README.md`); *tasks & status* →
GitHub issues; deep *designs* → `docs/*.md`.

**Before changing an area, read its behaviour spec** (`docs/behavior/`). A change
that alters behaviour updates the spec in the same PR and names the scenario IDs
it touched; tests cite the IDs they prove (`it('CONTACT-EDIT-05: …')`). Check
with `node scripts/behavior-coverage.mjs`. When a fix unblocks a waiting PR,
finish that PR the same day. When the user references "progress" or a large concept,
**read the issues + ADRs first — do not answer from memory.**

## Personal information never goes in the repo

This repo is public. Never commit a real person's name, email, phone number or street address — not in code, tests, fixtures, comments, docs, scripts, commit messages, PR titles or descriptions, PR comments or issues. Use placeholders (`Ann Example`, `member1@example.org`, `555-0100`). Describe real cases generically ("a Recording Brother who isn't on file"). Real data lives in DynamoDB and the private `tee-admin-backups` S3 bucket only. `apps/next/tests/no-pii-in-repo.test.ts` fails on personal email addresses; names can't be caught automatically, so check every diff before pushing. GitHub keeps a PR's commits and description edit history even after a fix, so a slip can only be fully removed by GitHub Support.

## Model Selection Guidelines (Opus vs Sonnet)

### Use Sonnet 4.5 for (Default):
- **End-to-End Feature Development**: Discovery, planning, implementation, and verification
- **File Operations**: Reading, searching, grepping files
- **Code Changes**: Simple edits, refactoring, restructuring
- **Bash Commands**: Running builds, tests, checking git status
- **Documentation**: Writing comments, updating READMEs, API docs
- **Type Checking**: Running TypeScript compiler, fixing type errors
- **Todo Management**: Updating task lists, marking items complete
- **Code Formatting**: Fixing indentation, organizing imports
- **Search & Discovery**: Finding files, understanding project structure
- **Complex Debugging**: Root cause analysis, multi-step debugging
- **API Design**: RESTful, GraphQL, following established patterns
- **Multi-File Refactoring**: Cross-cutting changes with dependency tracking
- **Business Logic**: Implementing complex domain rules and workflows
- **Security Analysis**: Authentication, authorization, routine security reviews
- **Performance Issues**: Identifying bottlenecks, standard optimizations

### Use Opus (4.1) for (Rare Cases):
- **Novel Architecture Design**: Completely new system components requiring deep innovation
- **Algorithmic Innovation**: Creating new algorithms, complex mathematical solutions
- **Critical Security Vulnerabilities**: Expert-level security analysis for zero-days
- **Performance Breakthroughs**: Algorithmic optimization requiring novel approaches
- **Complex Cross-System Design**: New integration patterns across multiple services
- **Research & Proof of Concepts**: Exploring uncharted technical territory

### Sonnet 4.5 Capabilities (New)
- **Advanced reasoning**: Complex multi-step problem solving
- **Deep code understanding**: Large codebase analysis and navigation
- **Context utilization**: Effective use of large conversation contexts
- **Error recovery**: Self-correction and debugging without escalation
- **Pattern recognition**: Identifying architectural patterns and anti-patterns
- **Dependency tracking**: Managing changes across related components

### Prompting for Efficiency
Default to Sonnet 4.5 for all tasks. Only escalate when:
- "This needs Opus:" - Novel problems, algorithmic innovation, or architectural redesign
- "Try Sonnet first, escalate if needed:" - Uncertain complexity

### Task Breakdown Strategy (Simplified)
1. **Start with Sonnet 4.5** (Default): Handles discovery → planning → implementation → verification
2. **Escalate to Opus only when**: Hitting novel problems, need algorithmic innovation, or major architectural redesign
3. **Return to Sonnet**: Once Opus provides design/strategy, Sonnet implements

## Project Overview

TEE Admin is a cross-platform monorepo for the Toronto East Christadelphian Ecclesia administrative system. Built with Turborepo, it includes web (Next.js), mobile (Expo), and email template (React Email) applications sharing common business logic and UI components.

## Development Commands

### Start Applications
- `yarn web` - Start Next.js web application (builds packages first)
- `yarn native` - Start Expo mobile application  
- `yarn email` - Start React Email template builder

### Build & Deploy
- `yarn build` - Build all packages (excludes next-app)
- `yarn web:prod` - Build Next.js for production
- `yarn web:prod:serve` - Serve production build locally

### Package Management
- `yarn` - Install dependencies
- `yarn fix` - Fix monorepo package dependencies
- `yarn check-deps` - Verify dependency version consistency

## Architecture

### Monorepo Structure
- `apps/next/` - Next.js web application with API routes
- `apps/expo/` - React Native mobile app
- `apps/email-builder/` - React Email templates
- `packages/app/` - Shared business logic and features
- `packages/ui/` - Cross-platform UI components (Tamagui)
- `packages/config/` - Tamagui configuration

### Key Technologies
- **Tamagui** - Cross-platform UI components with compile-time optimizations
- **Solito** - Cross-platform navigation between Next.js and React Native
- **Turborepo** - Monorepo build system and caching
- **NextAuth.js v5** - Authentication with Google OAuth and Credentials provider
- **AWS DynamoDB** - User data storage
- **AWS SES** - Email delivery service
- **Google Sheets API** - Data source integration
- **React Hook Form** - Form validation and state management
- **Lucide Icons** - Via @tamagui/lucide-icons for consistent iconography

### Next.js App Router Architecture
- **App Router (`apps/next/app/`)** - Full App Router implementation for all routes
- **Frontend Pages** - All user-facing pages migrated to App Router (`/page.tsx` pattern)
- **API Routes** - RESTful API endpoints using App Router (`/route.ts` pattern)
- **NextAuth.js v5** - Authentication fully integrated with App Router
- **Pages Router** - Completely phased out (migration completed)

### Authentication & Data Flow
- **Multi-provider authentication**: Google OAuth + Email/Password credentials
- **Email verification**: Required for new credential-based accounts
- **Invitation system**: 8-character codes with 7-day expiry and single-use enforcement
- **Password requirements**: Minimum 12 characters, spaces encouraged for passphrases
- **CRITICAL**: Single production DynamoDB - all environments use the SAME tables (`tee-admin`, `tee-schedules`, `tee-sync-status`)
- **CRITICAL — SES contact-list / topic edits are DESTRUCTIVE. Back up FIRST.** `aws sesv2 update-contact-list` (topic add/remove) **wipes every contact's `TopicPreferences`** (per-contact opt-ins/opt-outs) — a topic-list edit on 2026-07-04 zeroed the whole mailing list and there was no backup (SES was the source of truth; PersonRecords held no `sesTopicPreferences`). Before ANY `sesv2 update-contact-list` / `create-contact` / `delete-contact` / topic mutation: **export a full backup** (all contacts with `TopicPreferences` + `AttributesData` via `get-contact`, the topic list, and the account suppression list) and save it to the **private, encrypted `tee-admin-backups` S3 bucket** (`backups/` prefix) — **NEVER commit member emails / PII to the repo** (it's PII on GitHub; one visibility flip leaks it — the legacy `apps/next/data/contact-subscribers*.json` + `subscribed_email_audience_export_*.csv` exports have been removed from the tree; purging them from git history is pending, #78). The account-level **suppression list** (bounces/complaints — the "master scrub") is a SEPARATE system and survives topic edits; contact-list `TopicPreferences` do NOT. Recovery source of truth is the **directory**, not the stale `contact-subscribers*.json` (2024).
- **People/contacts**: Stored in DynamoDB PersonRecords (`PERSON#` prefix in `tee-admin` table) using adjacency list + overloaded GSI pattern. Each person has one PROFILE item + N EMAIL# items. Lookup by any email via GSI1 in O(1). **NEVER source people data from DIRECTORY#MEMBERS or Google Sheets.**
- Role-based access control (owner, admin, member, guest) stored on PersonRecord
- Privacy system: per-field visibility with role-based overrides (Owner sees all, Admin sees same-ecclesia)
- Google Sheets integration for **schedules/programs only** (NOT members or contacts)
- Email campaigns scheduled by AWS EventBridge rules calling `/api/cron/email-queue` (see `docs/ARCHITECTURE.md`)

### Cross-Platform Development & Package Architecture Rules

**CRITICAL**: The `packages/ui/` and `packages/app/` directories are shared between Next.js (web) and Expo (mobile). Follow these strict rules:

#### Platform-Specific Code Separation
- **Next.js-specific code** (e.g., `next-auth/react`, `next/navigation`) → **MUST** live in `apps/next/`
- **Expo-specific code** (e.g., React Native APIs) → **MUST** live in `apps/expo/`
- **Shared code** (business logic, UI components) → Lives in `packages/app/` and `packages/ui/`

#### Authentication State Management
- **Never import** `next-auth/react` or `next/navigation` in `packages/ui/` or `packages/app/`
- **Auth state must be passed down** as props from platform-specific code
- **Next.js auth hooks** → `apps/next/hooks/` (e.g., `use-user-role.tsx`, `use-admin-access.tsx`)
- **Expo auth hooks** → `apps/expo/hooks/` (when implemented)
- **Shared components** receive auth state as props (e.g., `userRole`, `isMemberOrHigher`)

#### Example Pattern
```typescript
// ❌ WRONG - Don't import next-auth in shared UI package
import { useSession } from 'next-auth/react'
export function SharedComponent() {
  const { data: session } = useSession() // Platform-specific!
}

// ✅ CORRECT - Receive auth state as props
export function SharedComponent({ userRole, isMemberOrHigher }) {
  // Use props passed from platform-specific parent
}
```

#### Avoiding Circular Dependencies
- Platform apps (`apps/next/`, `apps/expo/`) import from shared packages
- Shared packages (`packages/ui/`, `packages/app/`) **never** import from platform apps
- State flows downward: Platform → Shared, never upward: Shared → Platform

#### Build System Compatibility
- **Tamagui static extraction** runs during Next.js build and attempts to `require()` all UI components
- Any component importing ESM-only modules (like `next-auth/react`) will cause build failures
- Keep platform-specific dependencies out of shared packages to avoid `require()` errors

#### JSX Conditional Rendering (CRITICAL for React Native)

**NEVER** use `&&` for conditional JSX rendering. In React Native, falsy values (0, "", false) can leak into render output and cause crashes: "Text strings must be rendered within a <Text> component".

```typescript
// ❌ WRONG - Can crash React Native
{condition && <Component />}
{items.length && <List items={items} />}
{error && <ErrorMessage error={error} />}

// ✅ CORRECT - Safe for all platforms
{condition ? <Component /> : null}
{items.length > 0 ? <List items={items} /> : null}
{error ? <ErrorMessage error={error} /> : null}
```

This rule is enforced by ESLint via `react/jsx-no-leaked-render`. Run `yarn lint` to check and `yarn lint:fix` to auto-fix violations.

#### Reference Implementation
- `apps/next/hooks/use-user-role.tsx` - Next.js-specific auth hook
- `apps/next/hooks/use-admin-access.tsx` - Next.js-specific admin access hook
- `packages/ui/src/events/event-summary-card.tsx` - Shared component receiving auth props
- `packages/ui/src/events/event-detail-view.tsx` - Shared component receiving auth props

### App Router Architecture & Patterns

#### Hydration Safety
All client components use the `useHydrated` hook to prevent hydration mismatches:

```typescript
import { useHydrated } from '@my/app/hooks/use-hydrated'

export default function MyPage() {
  const isHydrated = useHydrated()
  
  if (!isHydrated) {
    return <Loading />
  }
  
  return <MyContent />
}
```

#### Page Structure
- **App Router Pages**: `/apps/next/app/[route]/page.tsx`
- **API Routes**: `/apps/next/app/api/[route]/route.ts`
- **Layouts**: `/apps/next/app/layout.tsx` (global layout)
- **Authentication**: NextAuth.js v5 integrated with App Router middleware

#### Migration Pattern
1. Create `/app/[route]/page.tsx` with `'use client'` directive
2. Import existing screen component from `@my/app/features/`
3. Add hydration safety with `useHydrated` hook
4. Update router imports (`next/router` → `next/navigation`)
5. Remove conflicting Pages Router routes
6. Add Playwright regression tests

### Form Component Architecture
- **React Hook Form integration**: Custom components (`FormInput`, `PasswordInput`) with built-in validation
- **Browser compatibility**: Proper `name` attributes and `autoComplete` values for password managers
- **Password visibility toggle**: Using Lucide Eye/EyeOff icons from @tamagui/lucide-icons
- **Consistent validation**: Error display and field state management across all forms

```typescript
// Standard form input pattern:
<FormInput
  control={control}
  name="email"
  label="Email Address"
  type="email"
  autoComplete="email"
  rules={{ required: 'Email is required' }}
/>

// Password input with visibility toggle:
<PasswordInput
  control={control}
  name="password"
  label="Password"
  autoComplete="current-password"
  rules={{ required: 'Password is required' }}
/>
```

### Email Scheduling System

Scheduled sends run from **AWS EventBridge rules** (account 911911532459, `ca-central-1`), not Vercel cron — `apps/next/vercel.json` has no crons. The rules are not defined in the repo.

- `tee-email-cron` — every :00 and :30 → `GET https://www.tee-admin.com/api/cron/email-queue` (sends whatever the schedules in `tee-send-queue` say is due)
- `tee-exhorter-heads-up` — `cron(0 14 ? * SAT *)` → `POST /api/cron/exhorter-heads-up`
- `tee-admin-health-check-schedule` — every 6 hours → Lambda `tee-admin-health-check` (`apps/next/aws-monitor/`)

Cron endpoints require `Authorization: Bearer $EMAIL_SENDER_SECRET` (the EventBridge connections send it). Recipients come from the mailing-list registry; SES topics are a safety net. Full map, targets and send paths: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) sections 5 and 7.

#### Email Types Available
- `newsletter` - Weekly newsletter
- `bible-class` - Bible class reminder
- `sunday-school` - Sunday school reminder
- `recap` - Memorial service (recap)

## Configuration Requirements

### Google Services Setup
Set `GOOGLE_SERVICE_ACCOUNT_KEY` in `apps/next/.env.local` for local dev — the full Google service account JSON (credentials + `sheet_ids` config) collapsed onto one line. The same env var is set on each Vercel project for production. There is no committed JSON file; the env var is the single source of truth.

### Environment Variables
Configure AWS credentials, Google OAuth, and DynamoDB settings in appropriate environment files.

## Testing & Linting

### Code Quality Commands
- `yarn workspace next-app lint` - Next.js linting
- `yarn workspace next-app typecheck` - TypeScript type checking
- `yarn web:prod` - Build Next.js for production
- `yarn build` - Build all packages (excludes next-app)

Always run lint and typecheck commands after implementing new features to ensure code quality.

## Deployment

See **Release flow** above: PRs merge to `staging` (→ staging.tee-admin.com), and the
"Promote to production" workflow moves `main` (→ production). Don't `vercel deploy --prod`
by hand; production must only ever run a commit that went through staging.
- Root: `apps/next`
- Install command: `yarn set version berry && yarn install`
- Build command: default
- Includes automated cron jobs for email campaigns

## ✅ Migration Status - COMPLETED

**MIGRATION COMPLETE** - Comprehensive modernization successfully completed following a systematic phased approach.

### Migration State: Phase 4 Complete - Full App Router Migration
- **Start Date**: June 30, 2025
- **Completion Date**: July 1, 2025  
- **Final Phase**: Phase 4 (App Router Migration)
- **Overall Progress**: 100% Complete
- **Status**: 🟢 **MIGRATION SUCCESSFUL**

## 🎨 Brand System & Component Development

### Brand Route Design System
TEE Admin includes a comprehensive brand system accessible at `/brand/*` routes for Admin/Owner roles only. This serves as our custom Storybook/Chromatic solution for component development and brand consistency.

**Brand System Routes:**
- `/brand/colours` - Color palette with accessibility testing
- `/brand/typography` - Typography hierarchy and examples
- `/brand/components` - Interactive component showcase
- `/brand/navigation` - Navigation testing environment
- `/brand/playground` - Feature flag testing area

### Component Development Workflow
1. **Component Creation**: All new components go in `packages/ui/src/`
2. **Brand Testing**: Add component variants to `/brand/components`
3. **Integration Testing**: Test with real data in `/brand/playground`
4. **Feature Flags**: Use feature flags for gradual rollout
5. **Production**: Deploy when ready via feature flag activation

### Feature Flag System
- **Location**: `packages/app/features/feature-flags/`
- **Usage**: Control visibility of new components and features
- **Testing**: Brand route allows safe testing without user exposure
- **Rollout**: Gradual deployment through flag percentage controls

### Brand Consistency Requirements
- **All UI components** must be showcased in brand system
- **Color usage** must follow brand palette definitions
- **Typography** must use defined hierarchy
- **Component props** must be documented with examples
- **Accessibility** must be tested and validated
- **Cross-platform** compatibility must be verified

### Development Guidelines
- **Never deploy directly to production** - use brand system first
- **Test all viewport sizes** in component showcase
- **Validate accessibility** using built-in contrast testing
- **Document component APIs** with interactive examples
- **Use feature flags** for any user-facing changes
- **Run TypeScript validation** after every major change: `yarn workspace next-app typecheck`
- **Capture learnings** in `DEVELOPMENT_LEARNINGS.md` when encountering complex issues
- **Test builds, not just dev** - run `yarn workspace next-app build` before commits

### Knowledge Management
- **Development Learnings**: [`DEVELOPMENT_LEARNINGS.md`](./DEVELOPMENT_LEARNINGS.md) - Comprehensive knowledge base of lessons learned, common pitfalls, and best practices
- **Update learnings** after fixing complex bugs, discovering new patterns, or establishing workflows
- **Review monthly** to keep knowledge current and actionable

### Current Version State (Post-Migration)
- **Node.js**: 24 LTS ✅
- **Next.js**: 15.3.4 ✅
- **React**: 19.x ✅
- **Expo**: SDK 53.0.13 ✅
- **React Native**: 0.77.x ✅
- **Tamagui**: 1.129.11 ✅
- **Architecture**: Full App Router ✅

### Completed Migration Phases
1. **Phase 1**: Node.js 22 + Next.js 15 + React 19 ✅
2. **Phase 2**: Tamagui 1.129.11 upgrade ✅
3. **Phase 3**: Expo SDK 53 + React Native 0.77 ✅
4. **Phase 4**: Complete App Router migration ✅

### Documentation
- **Architecture Reference**: `docs/ARCHITECTURE.md` - System boundaries, data contracts, integration patterns
- **Development Guide**: `docs/DEVELOPMENT.md` - Patterns, workflows, learnings
- **Infrastructure Guide**: `docs/INFRASTRUCTURE.md` - Deployment, email scheduling, AWS services
- **Migration Archive**: `docs/MIGRATION_ARCHIVE.md` - Historical migration records

### DynamoDB Key Naming Conventions
- **Legacy pattern**: Tables use `pkey/skey` attribute names (e.g., `tee-admin`, `tee-schedules`)
- **New standard**: New tables should use `PK/SK` following AWS best practices
- **Note**: Do not change existing tables; maintain backward compatibility with `pkey/skey`