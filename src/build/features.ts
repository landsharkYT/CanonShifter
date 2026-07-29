export function sectionedGenerationEnabled(
  environment: Partial<Pick<NodeJS.ProcessEnv, 'CANONSHIFTER_SECTIONED_GENERATION'>>
): boolean {
  return environment.CANONSHIFTER_SECTIONED_GENERATION !== '0';
}
