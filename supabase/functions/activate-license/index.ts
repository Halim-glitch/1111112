import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { handleLicenseRequest } from '../_shared/licenseHandler.ts';

Deno.serve(async (req: Request) => {
  return await handleLicenseRequest(req, 'activate');
});
