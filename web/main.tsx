import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { RenderBoundary } from './app/RenderBoundary';
// The cascade depends on this order: equal-strength rules in a later file win.
import './usage-budget.css';
import './emoji-picker.css';
import './groupAvatar.css';
import './chatCelebration.css';
import './poll-message.css';
import './parentChatCatalog.css';
import './account-settings.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/ui.css';
import './styles/auth.css';
import './styles/chat-list.css';
import './styles/conversation.css';
import './styles/composer.css';
import './styles/parent.css';
import './child-management.css';

createRoot(document.getElementById('root')!).render(
  <RenderBoundary>
    <App />
  </RenderBoundary>,
);
