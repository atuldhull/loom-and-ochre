/**
 * drizzle.config.ts points at this file; anything not re-exported here is invisible to
 * drizzle-kit and will silently vanish from the next snapshot. Every schema module joins
 * this list in the same commit that creates it.
 */
export * from './_columns';
export * from './admin';
// AdminSignInAttempt is an OPERATIONAL COUNTER, not a canon §8.2 entity (see the module's own
// note). It is listed here only because drizzle-kit silently ignores any module that is not.
export * from './admin-ops';
export * from './audit-log';
export * from './capacity';
export * from './cart';
export * from './catalogue';
export * from './customer';
export * from './engagement';
export * from './enums';
export * from './fulfilment';
export * from './inventory';
export * from './media';
export * from './ops';
export * from './orders';
export * from './payments';
export * from './spam';
export * from './taxonomy';
