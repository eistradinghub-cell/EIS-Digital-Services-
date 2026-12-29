# EIS Digital Services — Change Safety Standard

## Purpose

Changes must be isolated, reviewable, testable and reversible. A new service or a change to one feature must not silently alter unrelated customer, admin, wallet, navigation or verification behaviour.

This is an incremental architecture standard. Existing production code is not being rewritten in one large migration.

## Target architecture

New code should follow these boundaries:

- **Core (\`js/core/\`)** — shared infrastructure only: authenticated session access, routing, configuration, logging, common UI primitives and typed API contracts.
- **Features (\`js/features/<feature>/\`)** — feature-owned screens, state, validation and orchestration. Examples: wallet, marketplace, applications, identity verification and customer support.
- **Integrations (\`js/integrations/<provider>/\`)** — provider-specific HTTP/API adapters. Provider response formats, credentials and retry rules stay here or in the matching server-side integration.
- **Server functions (\`supabase/functions/<function>/\`)** — authenticated server-side use cases. Never expose provider secrets in browser code.
- **Database (\`supabase/migrations/\`)** — additive, reviewed schema changes with explicit constraints, RLS and rollback notes.
- **Shared UI (\`css/\` and reusable components)** — tokens and genuinely shared primitives. Feature-specific styling must be scoped to a feature root/class.

The existing \`js/dashboard.js\`, \`js/admin.js\`, large HTML pages and overlapping CSS files are legacy entry points. Move functionality out in small slices; do not replace these files wholesale.

## Dependency rules

1. A feature may import Core contracts and shared UI, but must not reach into another feature's private files.
2. Core must not import a feature.
3. Provider adapters must not own wallet balances, customer navigation or unrelated UI state.
4. Browser UI must call a feature API/use-case boundary; it must not implement privileged wallet settlement or provider-secret operations.
5. A service-specific change must use the shared service workflow contract and must not duplicate wallet debit/refund logic.
7. Provider-backed verifications and customer application workflows must remain separate. Application services must never be routed to a provider adapter merely because their labels contain NIN or BVN.
6. CSS for a feature must be scoped under that feature's root selector. Avoid broad selectors and new global overrides.
7. Do not change a shared contract without updating its consumers and regression tests in the same change.

## Service isolation contract

Every service should have a stable internal service ID and a definition that explicitly describes:

- service type and customer-facing label;
- category and input validation/schema;
- provider adapter and provider operation;
- EIS retail price source and provider cost lookup;
- synchronous or asynchronous completion strategy;
- result persistence and PDF/document strategy;
- enablement/availability policy;
- customer-safe errors and status mapping.

Adding a service should add or extend that service definition and its tests. It should not require editing unrelated services' request, wallet, navigation or result-rendering code. Existing database \`services.id\` values remain the stable link; display names must not be used as the only durable identifier.

## Financial and verification invariants

- Debit, provider request, settlement and refund must be idempotent and traceable by request ID/reference.
- Ambiguous provider outcomes remain pending/unknown for reconciliation; never retry a potentially paid request blindly.
- A request is not shown as completed until the required result/document is safely persisted and the service's completion contract is satisfied.
- Preserve the original identity result when a later slip/PDF operation adds document metadata.
- Keep provider PDF and EIS-generated customer document fields separate.
- Historic unknown requests must not be bulk-retried, refunded or rewritten as part of unrelated refactors.

## Required change workflow

1. Inspect the owning feature, its shared dependencies, relevant Supabase schema/RLS/RPCs and provider contract before editing.
2. Create a focused branch from current \`main\`.
3. Make the smallest change that satisfies the requirement; do not mix unrelated redesigns or refactors.
4. Add or update unit/contract/regression tests for the changed behaviour.
5. Run structural checks and the relevant feature tests. For financial/provider work, use mocks or safe non-billable checks; do not make live paid calls as a routine test.
6. Review the diff for unrelated files, secrets, broad CSS selectors, schema/RLS changes and accidental customer-facing provider details.
7. Open a pull request. Require passing checks and review before merging to \`main\`.
8. Verify the deployed commit and smoke-test the affected flow after deployment. Report anything not tested.

## Current automated gate

\`.github/workflows/architecture-safety.yml\` currently checks:

- local JavaScript/CSS references used by HTML pages;
- relative JavaScript module imports;
- JavaScript syntax;
- the presence of each Supabase Edge Function entrypoint.

These are baseline structural checks, not full behavioural tests. They do not yet prove wallet correctness, provider responses, RLS policy safety, responsive rendering or visual parity. Add focused tests as each feature is extracted into modules. The service workflow contract now verifies the complete audited 28-service inventory, separating provider verifications, schema-driven modifications, legacy BVN user applications and unconfigured placeholders.

## Incremental migration plan

1. Establish automated checks and protect the main-branch merge path.
2. Extract shared contracts and utilities without changing runtime behaviour.
3. Isolate the wallet and verification orchestration behind stable interfaces.
4. Move provider-specific operations into adapters with contract tests.
5. Split dashboard/admin features into independently loaded modules.
6. Consolidate duplicate CSS layers only after visual regression coverage exists.
7. Expand CI with service, wallet, RLS/migration and browser regression tests.

## Definition of done

A change is complete only when the owning feature works, shared dependencies still work, automated checks pass, relevant desktop/mobile flows are checked, the correct commit is deployed, and untested areas are clearly disclosed.
