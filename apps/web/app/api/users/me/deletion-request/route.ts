import { alphaRoute } from '@/lib/alpha-bff';

const deletion = alphaRoute('users/me/deletion-request', 'member');
export { deletion as GET, deletion as POST, deletion as DELETE };
