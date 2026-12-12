import { handleAiRecognize, type ApiRequest, type ApiResponse } from '../../server/aiHandlers.ts';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  await handleAiRecognize(req, res);
}
