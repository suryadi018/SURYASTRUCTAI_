import { handleHealth, type ApiRequest, type ApiResponse } from '../server/aiHandlers.ts';

export default function handler(req: ApiRequest, res: ApiResponse) {
  handleHealth(req, res);
}
