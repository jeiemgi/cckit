// Node resolve hook: gives 'cloudflare:workers' empty base classes, so @cloudflare/codemode can be imported
// in Node. Only the tests register it.
export async function resolve(specifier, context, next) {
  if (specifier === 'cloudflare:workers') {
    return {
      url: 'data:text/javascript,export class RpcTarget {} export class DurableObject {} export class WorkerEntrypoint {}',
      shortCircuit: true,
    };
  }
  return next(specifier, context);
}
