<?php

declare(strict_types=1);

namespace WerdenScience\Theme\Wishes\Api;

use Flarum\Http\RequestUtil;
use Flarum\User\User;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;
use WerdenScience\Theme\Wishes\WishException;
use WerdenScience\Theme\Wishes\WishService;

/**
 * Shared plumbing for /api/werden/... handlers.
 *
 * Success: JSON body from execute(). Expected business failures: JSON
 * `{ "error": CODE, "message": "中文提示" }` with the matching HTTP status.
 * Unexpected exceptions bubble up to Flarum's error handler (so they are logged,
 * never silently swallowed or turned into fake success).
 */
abstract class WishesHandler implements RequestHandlerInterface
{
    public function __construct(protected readonly WishService $wishes)
    {
    }

    final public function handle(ServerRequestInterface $request): ResponseInterface
    {
        try {
            return new JsonResponse($this->execute($request));
        } catch (WishException $e) {
            return new JsonResponse(['error' => $e->errorCode, 'message' => $e->getMessage()], $e->status);
        }
    }

    /** @return array<string, mixed> */
    abstract protected function execute(ServerRequestInterface $request): array;

    protected function actor(ServerRequestInterface $request): User
    {
        return RequestUtil::getActor($request);
    }

    /** Actor id of a signed-in user, or 401 for guests. */
    protected function actorId(ServerRequestInterface $request): int
    {
        $actor = $this->actor($request);
        if ($actor->isGuest()) {
            throw WishException::auth();
        }

        return (int) $actor->id;
    }

    /** Manager-only guard: 401 for guests, 403 for signed-in non-managers. */
    protected function requireManager(ServerRequestInterface $request): User
    {
        $actor = $this->actor($request);
        if ($actor->isGuest()) {
            throw WishException::auth();
        }
        if (! $this->canManage($actor)) {
            throw WishException::forbidden();
        }

        return $actor;
    }

    /**
     * W726: management is Admin-group only. Non-admin accounts (even with other
     * permissions) cannot use the management API; the /admin page is guarded by
     * Flarum's admin middleware plus an explicit isAdmin() check.
     */
    protected function canManage(User $actor): bool
    {
        return $actor->isAdmin();
    }

    /**
     * Actor info exposed to the frontend; never includes credentials.
     *
     * @return array<string, mixed>
     */
    protected function actorDto(User $actor): array
    {
        if ($actor->isGuest()) {
            return [
                'id' => null,
                'name' => '',
                'avatar' => null,
                'is_guest' => true,
                'is_admin' => false,
                'can_manage' => false,
            ];
        }

        $avatar = $actor->avatar_url;

        return [
            'id' => (int) $actor->id,
            'name' => (string) ($actor->display_name ?: $actor->username),
            'avatar' => is_string($avatar) && $avatar !== '' ? $avatar : null,
            'is_guest' => false,
            'is_admin' => $actor->isAdmin(),
            'can_manage' => $this->canManage($actor),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    protected function userMeta(User $actor): array
    {
        $actorId = $actor->isGuest() ? null : (int) $actor->id;

        return ['actor' => $this->actorDto($actor)] + $this->wishes->todayMeta($actorId);
    }

    /** @return array<string, mixed> */
    protected function input(ServerRequestInterface $request): array
    {
        $body = $request->getParsedBody();

        return is_array($body) ? $body : [];
    }

    /** @return array<string, mixed> */
    protected function query(ServerRequestInterface $request): array
    {
        $query = $request->getQueryParams();

        return is_array($query) ? $query : [];
    }

    /** Positive integer id from the route (merged into query params by Flarum's RouteHandlerFactory). */
    protected function idParam(ServerRequestInterface $request, string $key = 'id'): int
    {
        $value = $this->query($request)[$key] ?? null;
        if (is_int($value) && $value > 0) {
            return $value;
        }
        if (is_string($value) && ctype_digit($value) && (int) $value > 0) {
            return (int) $value;
        }

        throw new WishException('INVALID_ID', 400, '无效的编号。');
    }
}
