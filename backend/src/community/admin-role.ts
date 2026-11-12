import source from '../database/data-source.js';
const [action, id] = process.argv.slice(2);
if (
  !['grant', 'revoke'].includes(action ?? '') ||
  !id ||
  !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
    id,
  )
)
  throw new Error(
    'Usage: node dist/community/admin-role.js grant|revoke USER_UUID',
  );
try {
  await source.initialize();
  await source.transaction(async (m) => {
    const rows = await m.query(
      'SELECT id FROM users WHERE id=$1 FOR KEY SHARE',
      [id],
    );
    if (!rows.length) throw new Error('User does not exist');
    if (action === 'grant')
      await m.query(
        'INSERT INTO community_admins(user_id) VALUES($1) ON CONFLICT DO NOTHING',
        [id],
      );
    else await m.query('DELETE FROM community_admins WHERE user_id=$1', [id]);
  });
  console.log('Community role updated');
} finally {
  if (source.isInitialized) await source.destroy();
}
