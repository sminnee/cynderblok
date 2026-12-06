# Cynderblok docs

- [ADR 0001: the Cynderblok architecture](adr/0001-cynderblok-architecture.md)
- [Glossary](../CONTEXT.md)

## Subsystems

| Subsystem                              | Where                                                               | State                                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Database                               | `packages/cynderblok/migrations`, `src/db`, `src/schema`, `src/ops` | Built: tenant and shared tables, access levels, `withTenant`, single-tenant mode, generate, migrate, check |
| Lint                                   | `packages/cynderblok/src/eslint`                                    | Built: `no-unsafe-sql`, the `kernel` and `app` configs                                                     |
| Sign-in and API                        |                                                                     | Planned (task 2)                                                                                           |
| UI components and the browser app      |                                                                     | Planned (tasks 3 and 4)                                                                                    |
| Hosting, publishing, `cynderblok init` |                                                                     | Planned (task 5)                                                                                           |
