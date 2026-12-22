import { Performance } from '@gitroom/frontend/components/performance/performance.component';
import { Metadata } from 'next';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: `${
    isGeneralServerSide() ? 'Performance : Post++' : 'Gitroom Performance'
  }`,
  description: '',
};

export default async function Page() {
  return <Performance />;
}
