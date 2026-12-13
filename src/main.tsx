import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Guard React DOM reconciliation against browser auto-translate / extensions (e.g. Google Translate
// wrapping React text nodes inside <font> elements), which otherwise triggers
// NotFoundError: Failed to execute 'insertBefore' or 'removeChild' on 'Node'.
if (typeof Node === 'function' && Node.prototype) {
  const origRemoveChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(child: T): T {
    if (child && child.parentNode !== this) {
      return child;
    }
    return origRemoveChild.call(this, child) as T;
  };

  const origInsertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(
    newNode: T,
    referenceNode: Node | null
  ): T {
    if (referenceNode && referenceNode.parentNode !== this) {
      let wrapper: Node | null = referenceNode.parentNode;
      while (wrapper && wrapper.parentNode !== this) {
        wrapper = wrapper.parentNode;
      }
      if (wrapper && wrapper.parentNode === this) {
        return origInsertBefore.call(this, newNode, wrapper) as T;
      }
      return this.appendChild(newNode);
    }
    return origInsertBefore.call(this, newNode, referenceNode) as T;
  };
}

createRoot(document.getElementById('root')!).render(<App />);
