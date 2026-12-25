import { setupDomEnvironment } from './dom-setup';

// Initialize react-dom and @floating-ui/react once while happy-dom globals are present so
// module-level `typeof document !== 'undefined'` checks (controlled inputs, Floating UI layout
// effects) evaluate as client-side regardless of test file load order, then restore globals so
// non-DOM tests still run in a clean environment.
const initialDom = setupDomEnvironment();
await import('react-dom/client');
await import('@testing-library/react');
await import('@floating-ui/react');
initialDom.cleanup();
