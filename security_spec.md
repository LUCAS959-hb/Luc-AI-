# LUC AI — Especificação de Segurança Firestore

## 1. Invariantes de Dados
1. **Isolamento de PII (`/users/{userId}`)**: Apenas o próprio utilizador autenticado (`request.auth.uid == userId`) pode ler, criar, atualizar ou apagar o seu próprio perfil. `allow list` é estritamente `false`.
2. **Propriedade de Conversas (`/conversations/{conversationId}`)**: Uma conversa só pode existir com `userId == request.auth.uid`, `id == conversationId`, e timestamps do servidor (`request.time`). Apenas o proprietário pode ler, listar (`resource.data.userId == request.auth.uid`), atualizar campos permitidos (`title`, `categoryId`, `messageCount`, `updatedAt`) ou eliminar.
3. **Integridade Relacional de Mensagens (`/conversations/{conversationId}/messages/{messageId}`)**: Uma mensagem não pode existir sem uma conversa pai pertencente ao mesmo `request.auth.uid` (verificado via `getAfter()` no Master Gate para criação/leitura individual/remoção, e via `resource.data.userId == request.auth.uid` em `list`).
4. **Email Verificado**: Todas as operações de escrita exigem `request.auth.token.email_verified == true`.
5. **Campos Imutáveis e Proteção contra Shadow Fields**: `createdAt`, `uid`, `id`, `userId` e `conversationId` são imutáveis após a criação. Todas as entidades validam `keys().hasAll(...)` e `keys().hasOnly(...)` e limites de tamanho em todas as strings.

## 2. "Dirty Dozen" Payloads (Vetores de Ataque Bloqueados)
1. **Identity Spoofing em User**: Criar `/users/outro_uid` com `uid: "meu_uid"` -> `PERMISSION_DENIED`.
2. **Ghost Field em User**: Criar `/users/meu_uid` com campo extra `isAdmin: true` -> `PERMISSION_DENIED`.
3. **Listagem de Utilizadores (PII Scraping)**: `list` em `/users` -> `PERMISSION_DENIED`.
4. **Email Não Verificado**: Criar conversa com `email_verified: false` -> `PERMISSION_DENIED`.
5. **Timestamp Falso**: Criar conversa com `createdAt` manual no passado -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Criar documento com ID de 200 caracteres ou caracteres inválidos (`../`) -> `PERMISSION_DENIED`.
7. **Hijack de Conversa**: Criar conversa com `userId` de outro utilizador -> `PERMISSION_DENIED`.
8. **Alteração de Campo Imutável**: Atualizar `createdAt` ou `userId` numa conversa existente -> `PERMISSION_DENIED`.
9. **Category Inválida**: Criar conversa com `categoryId: "hacked"` fora da lista permitida -> `PERMISSION_DENIED`.
10. **Mensagem Órfã / Cruzada**: Criar mensagem em conversa pertencente a outro utilizador -> `PERMISSION_DENIED`.
11. **Value Poisoning em Mensagem**: Enviar `content` com > 32000 caracteres ou `role: "system"` -> `PERMISSION_DENIED`.
12. **Query Trust Bypass**: `list` em `/conversations` sem filtro `where("userId", "==", uid)` -> `PERMISSION_DENIED`.
