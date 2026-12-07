import { createLazyFileRoute } from '@tanstack/react-router';
import { Hebi8Setting } from '@/components/settings/hebi8-setting';

export const Route = createLazyFileRoute('/$workspaceName/_auth/settings/hebi8')({
  component: Hebi8Setting,
});
