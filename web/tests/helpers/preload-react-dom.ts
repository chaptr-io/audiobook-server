import { setupDomEnvironment } from './dom-setup';

// Initialize react-dom once while happy-dom globals are present so controlled
// <input>/<textarea> onChange events work regardless of test file load order,
// then restore globals so non-DOM tests still run in a clean environment.
const initialDom = setupDomEnvironment();
await import('react-dom/client');
await import('@testing-library/react');
initialDom.cleanup();
