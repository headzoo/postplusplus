import { ContinueThirdParty } from '@gitroom/frontend/components/third-parties/continue.third-party';

export const dynamic = 'force-dynamic';

export default async function Page(props: {
  params: Promise<{
    provider: string;
  }>;
  searchParams: Promise<any>;
}) {
  const searchParams = await props.searchParams;
  const { provider } = await props.params;
  return <ContinueThirdParty provider={provider} searchParams={searchParams} />;
}
