<?php
declare(strict_types=1);

date_default_timezone_set('America/Bogota');
session_set_cookie_params([
	'lifetime' => 0,
	'path' => '/',
	'httponly' => true,
	'samesite' => 'Lax',
]);
session_start();

header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function respond(array $payload, int $status = 200): void
{
	http_response_code($status);
	header('Content-Type: application/json; charset=utf-8');
	echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
	exit;
}

function fail(string $message, int $status = 400): void
{
	respond(['error' => $message], $status);
}

function input_data(): array
{
	$raw = file_get_contents('php://input');
	$data = $raw === false || $raw === '' ? null : json_decode($raw, true);
	return is_array($data) ? $data : $_POST;
}

function csrf_token(): string
{
	if (empty($_SESSION['token_csrf'])) {
		$_SESSION['token_csrf'] = bin2hex(random_bytes(32));
	}
	return (string) $_SESSION['token_csrf'];
}

function verify_csrf(): void
{
	$sent = (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
	$stored = (string) ($_SESSION['token_csrf'] ?? '');
	if ($sent === '' || $stored === '' || !hash_equals($stored, $sent)) {
		fail('La sesión expiró. Recarga la página e inténtalo nuevamente.', 419);
	}
}

function user_record(PDO $db, int $id): ?array
{
	$query = $db->prepare(
		'SELECT U.IdUsuario, U.NombreUsuario, U.CorreoUsuario, U.TelefonoUsuario,
			U.TipoFotoPerfil,
			GROUP_CONCAT(DISTINCT R.NombreRol ORDER BY R.NombreRol SEPARATOR ", ") AS Roles
		 FROM Usuarios U
		 LEFT JOIN Rol R ON R.IdUsuario = U.IdUsuario
		 WHERE U.IdUsuario = :id
		 GROUP BY U.IdUsuario, U.NombreUsuario, U.CorreoUsuario, U.TelefonoUsuario, U.TipoFotoPerfil'
	);
	$query->execute([':id' => $id]);
	$row = $query->fetch();
	if (!$row) {
		return null;
	}

	$roles = array_filter(array_map('trim', explode(',', (string) ($row['Roles'] ?? ''))));
	$role = in_array('Administrador', $roles, true)
		? 'Administrador'
		: (in_array('Estilista', $roles, true) ? 'Estilista' : 'Cliente');
	return [
		'id' => (int) $row['IdUsuario'],
		'name' => (string) $row['NombreUsuario'],
		'email' => (string) $row['CorreoUsuario'],
		'phone' => (string) ($row['TelefonoUsuario'] ?? ''),
		'role' => $role,
		'roles' => $roles,
		'photoUrl' => $row['TipoFotoPerfil']
			? './api.php?action=photo&id=' . (int) $row['IdUsuario']
			: '',
	];
}

function signed_in_user(PDO $db): ?array
{
	$id = filter_var($_SESSION['usuario_id'] ?? null, FILTER_VALIDATE_INT);
	if ($id === false || $id === null || $id < 1) {
		return null;
	}
	$user = user_record($db, $id);
	if (!$user) {
		$_SESSION = [];
		session_regenerate_id(true);
		return null;
	}
	return $user;
}

function require_user(PDO $db): array
{
	$user = signed_in_user($db);
	if (!$user) {
		fail('Inicia sesión para continuar.', 401);
	}
	return $user;
}

function require_admin(array $user): void
{
	if ($user['role'] !== 'Administrador') {
		fail('No tienes permiso para administrar usuarios o servicios.', 403);
	}
}

function require_staff(array $user): void
{
	if (!in_array($user['role'], ['Administrador', 'Estilista'], true)) {
		fail('No tienes permiso para consultar esta sección.', 403);
	}
}

function duration_minutes(?string $duration): int
{
	if (!$duration) {
		return 60;
	}
	$parts = array_map('intval', explode(':', $duration));
	return (int) floor((($parts[0] ?? 1) * 60) + ($parts[1] ?? 0) + (($parts[2] ?? 0) / 60));
}

function valid_date(string $value): bool
{
	$date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
	return $date !== false && $date->format('Y-m-d') === $value;
}

function list_appointments(PDO $db, array $user): array
{
	if (in_array($user['role'], ['Administrador', 'Estilista'], true)) {
		$sql = "SELECT C.IdCita, C.IdUsuario, C.IdPedido, C.Fecha, C.Hora, C.Estado,
				C.Comentario, C.Duracion, P.Total
			FROM Cita C
			LEFT JOIN Pedido P ON P.IdPedido = C.IdPedido
			WHERE C.IdPedido IS NOT NULL
			ORDER BY C.Fecha DESC, C.Hora DESC";
		$query = $db->query($sql);
	} else {
		$query = $db->prepare(
			'SELECT C.IdCita, C.IdUsuario, C.IdPedido, C.Fecha, C.Hora, C.Estado,
				C.Comentario, C.Duracion, P.Total
			 FROM Cita C
			 LEFT JOIN Pedido P ON P.IdPedido = C.IdPedido
			 WHERE C.IdUsuario = :id
			 ORDER BY C.Fecha DESC, C.Hora DESC'
		);
		$query->execute([':id' => $user['id']]);
	}
	return array_map(static function (array $row): array {
		return [
			'id' => (int) $row['IdCita'],
			'userId' => $row['IdUsuario'] === null ? null : (int) $row['IdUsuario'],
			'orderId' => $row['IdPedido'] === null ? null : (int) $row['IdPedido'],
			'date' => (string) $row['Fecha'],
			'time' => substr((string) $row['Hora'], 0, 5),
			'status' => (string) ($row['Estado'] ?? 'Pendiente'),
			'detail' => (string) ($row['Comentario'] ?? ''),
			'duration' => duration_minutes($row['Duracion'] === null ? null : (string) $row['Duracion']),
			'total' => (int) ($row['Total'] ?? 0),
		];
	}, $query->fetchAll());
}

function list_finances(PDO $db): array
{
	$query = $db->query(
		'SELECT IdFinanzas, IdUsuario, IdPedido, Transaccion, TipoIngreso, Nombre,
			Monto, Fecha, Estado
		 FROM Finanzas ORDER BY Fecha DESC, IdFinanzas DESC'
	);
	return array_map(static function (array $row): array {
		return [
			'id' => (int) $row['IdFinanzas'],
			'userId' => $row['IdUsuario'] === null ? null : (int) $row['IdUsuario'],
			'orderId' => $row['IdPedido'] === null ? null : (int) $row['IdPedido'],
			'transaction' => (string) $row['Transaccion'],
			'category' => (string) $row['TipoIngreso'],
			'name' => (string) $row['Nombre'],
			'amount' => (int) $row['Monto'],
			'date' => (string) $row['Fecha'],
			'status' => (string) $row['Estado'],
		];
	}, $query->fetchAll());
}

function list_users(PDO $db): array
{
	$query = $db->query(
		"SELECT U.IdUsuario, U.NombreUsuario, U.CorreoUsuario, U.TelefonoUsuario,
			U.TipoFotoPerfil,
			COALESCE(
				(SELECT R.NombreRol FROM Rol R WHERE R.IdUsuario = U.IdUsuario
				 ORDER BY (R.NombreRol = 'Administrador') DESC LIMIT 1),
				'Sin rol'
			) AS NombreRol
		 FROM Usuarios U ORDER BY U.IdUsuario ASC"
	);
	return array_map(static function (array $row): array {
		return [
			'id' => (int) $row['IdUsuario'],
			'name' => (string) $row['NombreUsuario'],
			'email' => (string) $row['CorreoUsuario'],
			'phone' => (string) ($row['TelefonoUsuario'] ?? ''),
			'role' => (string) $row['NombreRol'],
			'photoUrl' => $row['TipoFotoPerfil']
				? './api.php?action=photo&id=' . (int) $row['IdUsuario']
				: '',
		];
	}, $query->fetchAll());
}

function list_services(PDO $db, bool $includeInactive): array
{
	$query = $db->query(
		'SELECT IdServicio, Nombre, Descripcion, Precio, DuracionMinutos, Activo
		 FROM Servicio ' . ($includeInactive ? '' : 'WHERE Activo = 1 ') .
		'ORDER BY Activo DESC, Nombre ASC'
	);
	return array_map(static function (array $row): array {
		return [
			'id' => (int) $row['IdServicio'],
			'name' => (string) $row['Nombre'],
			'description' => (string) $row['Descripcion'],
			'price' => (int) $row['Precio'],
			'duration' => (int) $row['DuracionMinutos'],
			'active' => (bool) $row['Activo'],
		];
	}, $query->fetchAll());
}

function login_user(PDO $db, array $data): void
{
	$email = trim((string) ($data['email'] ?? ''));
	$password = (string) ($data['password'] ?? '');
	if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $password === '') {
		fail('Correo o contraseña incorrectos.', 401);
	}
	$query = $db->prepare(
		'SELECT IdUsuario, PasswordUsuario FROM Usuarios WHERE CorreoUsuario = :email LIMIT 1'
	);
	$query->execute([':email' => $email]);
	$row = $query->fetch();
	if (!$row) {
		fail('Correo o contraseña incorrectos.', 401);
	}

	$storedPassword = (string) $row['PasswordUsuario'];
	$info = password_get_info($storedPassword);
	$isHash = $info['algo'] !== null && $info['algo'] !== 0;
	$valid = $isHash
		? password_verify($password, $storedPassword)
		: hash_equals($storedPassword, $password);
	if (!$valid) {
		fail('Correo o contraseña incorrectos.', 401);
	}
	if (!$isHash) {
		$update = $db->prepare('UPDATE Usuarios SET PasswordUsuario = :password WHERE IdUsuario = :id');
		$update->execute([
			':password' => password_hash($password, PASSWORD_DEFAULT),
			':id' => (int) $row['IdUsuario'],
		]);
	}

	session_regenerate_id(true);
	$_SESSION['usuario_id'] = (int) $row['IdUsuario'];
	$_SESSION['token_csrf'] = bin2hex(random_bytes(32));
	$user = user_record($db, (int) $row['IdUsuario']);
	respond(['user' => $user, 'csrf' => csrf_token()]);
}

function register_user(PDO $db, array $data): void
{
	$name = trim((string) ($data['name'] ?? ''));
	$email = trim((string) ($data['email'] ?? ''));
	$password = (string) ($data['password'] ?? '');
	$phone = trim((string) ($data['phone'] ?? ''));
	if ($name === '' || mb_strlen($name) > 100 || !filter_var($email, FILTER_VALIDATE_EMAIL)
		|| mb_strlen($email) > 150 || mb_strlen($phone) > 30 || strlen($password) < 6) {
		fail('Revisa tus datos; la contraseña debe tener al menos 6 caracteres.');
	}
	$check = $db->prepare('SELECT 1 FROM Usuarios WHERE CorreoUsuario = :email LIMIT 1');
	$check->execute([':email' => $email]);
	if ($check->fetchColumn()) {
		fail('Ya existe una cuenta con ese correo electrónico.', 409);
	}

	$db->beginTransaction();
	try {
		$insert = $db->prepare(
			'INSERT INTO Usuarios (NombreUsuario, CorreoUsuario, PasswordUsuario, TelefonoUsuario)
			 VALUES (:name, :email, :password, :phone)'
		);
		$insert->execute([
			':name' => $name,
			':email' => $email,
			':password' => password_hash($password, PASSWORD_DEFAULT),
			':phone' => $phone === '' ? null : $phone,
		]);
		$id = (int) $db->lastInsertId();
		$role = $db->prepare("INSERT INTO Rol (IdUsuario, NombreRol) VALUES (:id, 'Cliente')");
		$role->execute([':id' => $id]);
		$db->commit();
	} catch (Throwable $error) {
		$db->rollBack();
		throw $error;
	}

	respond(['id' => $id, 'name' => $name], 201);
}

function update_profile(PDO $db, array $viewer, array $data): void
{
	$id = filter_var($data['id'] ?? $viewer['id'], FILTER_VALIDATE_INT);
	$name = trim((string) ($data['name'] ?? ''));
	$email = trim((string) ($data['email'] ?? ''));
	$phone = trim((string) ($data['phone'] ?? ''));
	if ($id === false || $id === null || $id < 1) {
		fail('No se encontró el usuario solicitado.', 404);
	}
	if ($id !== $viewer['id'] && $viewer['role'] !== 'Administrador') {
		fail('No tienes permiso para editar este perfil.', 403);
	}
	if ($name === '' || mb_strlen($name) > 100 || !filter_var($email, FILTER_VALIDATE_EMAIL)
		|| mb_strlen($email) > 150 || mb_strlen($phone) > 30) {
		fail('Completa correctamente el nombre, correo y teléfono.');
	}
	$duplicate = $db->prepare(
		'SELECT 1 FROM Usuarios WHERE CorreoUsuario = :email AND IdUsuario <> :id LIMIT 1'
	);
	$duplicate->execute([':email' => $email, ':id' => $id]);
	if ($duplicate->fetchColumn()) {
		fail('Ya existe una cuenta con ese correo electrónico.', 409);
	}
	$update = $db->prepare(
		'UPDATE Usuarios SET NombreUsuario = :name, CorreoUsuario = :email,
			TelefonoUsuario = :phone WHERE IdUsuario = :id'
	);
	$update->execute([
		':name' => $name,
		':email' => $email,
		':phone' => $phone === '' ? null : $phone,
		':id' => $id,
	]);
	respond(['user' => user_record($db, $id)]);
}

function upload_photo(PDO $db, array $viewer): void
{
	$id = filter_var($_POST['id'] ?? $viewer['id'], FILTER_VALIDATE_INT);
	if ($id === false || $id === null || $id < 1) {
		fail('No se encontró el usuario solicitado.', 404);
	}
	if ($id !== $viewer['id'] && $viewer['role'] !== 'Administrador') {
		fail('No tienes permiso para cambiar esta foto.', 403);
	}
	$file = $_FILES['photo'] ?? null;
	if (!$file || $file['error'] !== UPLOAD_ERR_OK || $file['size'] > 2 * 1024 * 1024) {
		fail('Usa una imagen JPG, PNG o WebP de hasta 2 MB.');
	}
	$content = file_get_contents($file['tmp_name']);
	$finfo = new finfo(FILEINFO_MIME_TYPE);
	$type = $content === false ? '' : $finfo->buffer($content);
	$dimensions = $content === false ? false : @getimagesizefromstring($content);
	if ($content === false || !in_array($type, ['image/jpeg', 'image/png', 'image/webp'], true)
		|| !$dimensions || $dimensions[0] > 3000 || $dimensions[1] > 3000
		|| ($dimensions[0] * $dimensions[1]) > 9000000) {
		fail('La imagen debe ser JPG, PNG o WebP y no superar 3000 × 3000 píxeles.');
	}
	$update = $db->prepare(
		'UPDATE Usuarios SET FotoPerfil = :photo, TipoFotoPerfil = :type WHERE IdUsuario = :id'
	);
	$update->bindValue(':photo', $content, PDO::PARAM_LOB);
	$update->bindValue(':type', $type);
	$update->bindValue(':id', $id, PDO::PARAM_INT);
	$update->execute();
	respond(['ok' => true]);
}

function create_order(PDO $db, array $user, array $data): void
{
	$date = trim((string) ($data['date'] ?? ''));
	$time = trim((string) ($data['time'] ?? ''));
	$items = $data['items'] ?? [];
	$validTime = DateTimeImmutable::createFromFormat('!H:i', $time);
	if (!valid_date($date) || $date < date('Y-m-d') || !$validTime
		|| $validTime->format('H:i') !== $time || ((int) $validTime->format('i') % 30) !== 0
		|| ($date === date('Y-m-d') && $time <= date('H:i')) || !is_array($items) || $items === []) {
		fail('Selecciona una fecha futura y una hora válida en intervalos de 30 minutos.');
	}

	$lines = [];
	$total = 0;
	$duration = 0;
	$findService = $db->prepare(
		'SELECT IdServicio, Nombre, Precio, DuracionMinutos
		 FROM Servicio WHERE IdServicio = :id AND Activo = 1'
	);
	foreach ($items as $item) {
		$id = filter_var($item['serviceId'] ?? null, FILTER_VALIDATE_INT);
		$quantity = filter_var($item['quantity'] ?? null, FILTER_VALIDATE_INT);
		if ($id === false || $id === null || $id < 1 || $quantity === false || $quantity === null
			|| $quantity < 1 || $quantity > 20) {
			fail('El carrito contiene un servicio o cantidad inválida.');
		}
		$findService->execute([':id' => $id]);
		$service = $findService->fetch();
		if (!$service) {
			fail('Uno de los servicios ya no está disponible.', 409);
		}
		$line = [
			'id' => (int) $service['IdServicio'],
			'name' => (string) $service['Nombre'],
			'price' => (int) $service['Precio'],
			'quantity' => $quantity,
			'duration' => (int) $service['DuracionMinutos'],
		];
		$lines[] = $line;
		$total += $line['price'] * $quantity;
		$duration += $line['duration'] * $quantity;
	}

	$startMinute = ((int) $validTime->format('H') * 60) + (int) $validTime->format('i');
	if ($duration < 1 || $duration > 720 || $startMinute + $duration >= 1440) {
		fail('La duración total del pedido debe caber en el mismo día de agenda.');
	}
	$endTime = $validTime->modify('+' . $duration . ' minutes')->format('H:i:s');
	$check = $db->prepare(
		"SELECT COUNT(*) FROM Cita
		 WHERE Fecha = :date
		 AND (Estado IS NULL OR Estado NOT IN ('Cancelada', 'Anulada'))
		 AND TIME_TO_SEC(Hora) < TIME_TO_SEC(:end)
		 AND TIME_TO_SEC(ADDTIME(Hora, SEC_TO_TIME(COALESCE(TIME_TO_SEC(Duracion), 3600))))
			> TIME_TO_SEC(:start)"
	);
	$check->execute([
		':date' => $date,
		':end' => $endTime,
		':start' => $validTime->format('H:i:s'),
	]);
	if ((int) $check->fetchColumn() > 0) {
		fail('Ese horario ya no está disponible. Elige otro turno.', 409);
	}

	$db->beginTransaction();
	try {
		$userQuery = $db->prepare(
			'SELECT NombreUsuario, CorreoUsuario, TelefonoUsuario FROM Usuarios WHERE IdUsuario = :id'
		);
		$userQuery->execute([':id' => $user['id']]);
		$details = $userQuery->fetch();
		if (!$details) {
			fail('La cuenta ya no está disponible. Inicia sesión nuevamente.', 401);
		}
		$order = $db->prepare(
			"INSERT INTO Pedido (IdUsuario, NombreCliente, CorreoCliente, TelefonoCliente, Estado, Total)
			 VALUES (:user, :name, :email, :phone, 'Pendiente', :total)"
		);
		$order->execute([
			':user' => $user['id'],
			':name' => $details['NombreUsuario'],
			':email' => $details['CorreoUsuario'],
			':phone' => $details['TelefonoUsuario'] ?: null,
			':total' => $total,
		]);
		$orderId = (int) $db->lastInsertId();

		$detail = $db->prepare(
			'INSERT INTO DetallePedido (IdPedido, IdServicio, NombreServicio, PrecioUnitario, Cantidad)
			 VALUES (:order, :service, :name, :price, :quantity)'
		);
		foreach ($lines as $line) {
			$detail->execute([
				':order' => $orderId,
				':service' => $line['id'],
				':name' => $line['name'],
				':price' => $line['price'],
				':quantity' => $line['quantity'],
			]);
		}

		$appointment = $db->prepare(
			"INSERT INTO Cita (IdUsuario, IdPedido, Fecha, Hora, Estado, Comentario, Duracion)
			 VALUES (:user, :order, :date, :time, 'Pendiente', :comment, SEC_TO_TIME(:duration))"
		);
		$description = implode(', ', array_map(
			static fn(array $line): string => $line['name'] . ' x ' . $line['quantity'],
			$lines
		));
		$appointment->execute([
			':user' => $user['id'],
			':order' => $orderId,
			':date' => $date,
			':time' => $validTime->format('H:i:s'),
			':comment' => 'Pedido #' . $orderId . ' - ' . $description,
			':duration' => $duration * 60,
		]);
		$finance = $db->prepare(
			"INSERT INTO Finanzas (IdUsuario, IdPedido, Transaccion, TipoIngreso, Nombre, Monto, Fecha, Estado)
			 VALUES (:user, :order, 'Ingreso', 'Servicio', :name, :total, :date, 'Proyectado')"
		);
		$finance->execute([
			':user' => $user['id'],
			':order' => $orderId,
			':name' => 'Pedido #' . $orderId,
			':total' => $total,
			':date' => $date,
		]);
		$db->commit();
	} catch (Throwable $error) {
		$db->rollBack();
		throw $error;
	}
	respond(['orderId' => $orderId], 201);
}

try {
	$db = require __DIR__ . '/db.php';
	$action = (string) ($_GET['action'] ?? '');
	$method = (string) ($_SERVER['REQUEST_METHOD'] ?? 'GET');

	if ($action === 'photo' && $method === 'GET') {
		$viewer = require_user($db);
		$id = filter_var($_GET['id'] ?? null, FILTER_VALIDATE_INT);
		if ($id === false || $id === null || $id < 1) {
			fail('No se encontró la foto solicitada.', 404);
		}
		if ($id !== $viewer['id'] && $viewer['role'] !== 'Administrador') {
			fail('No tienes permiso para consultar esta foto.', 403);
		}
		$query = $db->prepare('SELECT FotoPerfil, TipoFotoPerfil FROM Usuarios WHERE IdUsuario = :id');
		$query->execute([':id' => $id]);
		$photo = $query->fetch();
		if (!$photo || !$photo['FotoPerfil']
			|| !in_array($photo['TipoFotoPerfil'], ['image/jpeg', 'image/png', 'image/webp'], true)) {
			http_response_code(204);
			exit;
		}
		header('Content-Type: ' . $photo['TipoFotoPerfil']);
		header('Cache-Control: private, no-store');
		echo $photo['FotoPerfil'];
		exit;
	}

	if ($action === 'bootstrap' && $method === 'GET') {
		$user = signed_in_user($db);
		$isAdmin = $user && $user['role'] === 'Administrador';
		$isStaff = $user && in_array($user['role'], ['Administrador', 'Estilista'], true);
		respond([
			'user' => $user,
			'users' => $isAdmin ? list_users($db) : [],
			'services' => list_services($db, (bool) $isAdmin),
			'appointments' => $user ? list_appointments($db, $user) : [],
			'finances' => $isStaff ? list_finances($db) : [],
			'csrf' => csrf_token(),
		]);
	}

	if ($method !== 'POST') {
		fail('Acción o método no permitido.', 405);
	}
	verify_csrf();
	$data = input_data();

	switch ($action) {
		case 'login':
			login_user($db, $data);
			break;
		case 'register':
			register_user($db, $data);
			break;
		case 'logout':
			require_user($db);
			$_SESSION = [];
			session_regenerate_id(true);
			$_SESSION['token_csrf'] = bin2hex(random_bytes(32));
			respond(['ok' => true, 'csrf' => csrf_token()]);
		case 'updateProfile':
			update_profile($db, require_user($db), $data);
			break;
		case 'uploadProfilePhoto':
			upload_photo($db, require_user($db));
			break;
		case 'deleteProfilePhoto':
			$user = require_user($db);
			$id = filter_var($data['id'] ?? $user['id'], FILTER_VALIDATE_INT);
			if ($id === false || $id === null || ($id !== $user['id'] && $user['role'] !== 'Administrador')) {
				fail('No tienes permiso para quitar esta foto.', 403);
			}
			$delete = $db->prepare(
				'UPDATE Usuarios SET FotoPerfil = NULL, TipoFotoPerfil = NULL WHERE IdUsuario = :id'
			);
			$delete->execute([':id' => $id]);
			respond(['ok' => true]);
		case 'createService':
			$user = require_user($db);
			require_admin($user);
			$name = trim((string) ($data['name'] ?? ''));
			$description = trim((string) ($data['description'] ?? ''));
			$price = filter_var($data['price'] ?? null, FILTER_VALIDATE_INT);
			$duration = filter_var($data['duration'] ?? null, FILTER_VALIDATE_INT);
			if ($name === '' || mb_strlen($name) > 100 || $description === '' || mb_strlen($description) > 200
				|| $price === false || $price === null || $price < 0
				|| $duration === false || $duration === null || $duration < 15 || $duration > 720) {
				fail('Revisa el nombre, descripción, precio y duración del servicio.');
			}
			$create = $db->prepare(
				'INSERT INTO Servicio (Nombre, Descripcion, Precio, DuracionMinutos, Activo)
				 VALUES (:name, :description, :price, :duration, 1)'
			);
			$create->execute([
				':name' => $name,
				':description' => $description,
				':price' => $price,
				':duration' => $duration,
			]);
			respond(['id' => (int) $db->lastInsertId()], 201);
		case 'toggleService':
			$user = require_user($db);
			require_admin($user);
			$id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT);
			if ($id === false || $id === null || $id < 1) {
				fail('Servicio no válido.');
			}
			$toggle = $db->prepare('UPDATE Servicio SET Activo = 1 - Activo WHERE IdServicio = :id');
			$toggle->execute([':id' => $id]);
			if ($toggle->rowCount() === 0) {
				$exists = $db->prepare('SELECT 1 FROM Servicio WHERE IdServicio = :id');
				$exists->execute([':id' => $id]);
				if (!$exists->fetchColumn()) {
					fail('No se encontró el servicio solicitado.', 404);
				}
			}
			respond(['ok' => true]);
		case 'checkout':
			create_order($db, require_user($db), $data);
			break;
		case 'expense':
			$user = require_user($db);
			require_staff($user);
			$name = trim((string) ($data['name'] ?? ''));
			$category = (string) ($data['category'] ?? '');
			$amount = filter_var($data['amount'] ?? null, FILTER_VALIDATE_INT);
			$date = trim((string) ($data['date'] ?? ''));
			if ($name === '' || mb_strlen($name) > 100
				|| !in_array($category, ['Compra', 'Mantenimiento', 'Operación', 'Otro'], true)
				|| $amount === false || $amount === null || $amount < 1
				|| !valid_date($date) || $date > date('Y-m-d')) {
				fail('Revisa el concepto, la categoría, el monto y la fecha del gasto.');
			}
			$expense = $db->prepare(
				"INSERT INTO Finanzas (IdUsuario, Transaccion, TipoIngreso, Nombre, Monto, Fecha, Estado)
				 VALUES (:user, 'Gasto', :category, :name, :amount, :date, 'Confirmado')"
			);
			$expense->execute([
				':user' => $user['id'],
				':category' => $category,
				':name' => $name,
				':amount' => $amount,
				':date' => $date,
			]);
			respond(['id' => (int) $db->lastInsertId()], 201);
		case 'appointment':
			$user = require_user($db);
			require_staff($user);
			$id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT);
			$actionName = (string) ($data['action'] ?? '');
			if ($id === false || $id === null || $id < 1
				|| !in_array($actionName, ['realizar', 'cancelar'], true)) {
				fail('Acción de agenda no válida.');
			}
			$db->beginTransaction();
			try {
				$find = $db->prepare(
					'SELECT IdCita, IdPedido, Estado, Fecha, Hora, Duracion
					 FROM Cita WHERE IdCita = :id FOR UPDATE'
				);
				$find->execute([':id' => $id]);
				$appointment = $find->fetch();
				if (!$appointment || !in_array($appointment['Estado'], ['Pendiente', 'Confirmada'], true)
					|| $appointment['IdPedido'] === null) {
					fail('No se encontró una cita pendiente para ese pedido.', 409);
				}
				$orderId = (int) $appointment['IdPedido'];
				if ($actionName === 'realizar') {
					$minutes = duration_minutes($appointment['Duracion'] === null ? null : (string) $appointment['Duracion']);
					$end = (new DateTimeImmutable($appointment['Fecha'] . ' ' . $appointment['Hora']))
						->modify('+' . $minutes . ' minutes');
					if ($end > new DateTimeImmutable()) {
						fail('El ingreso se confirma después de terminar el servicio.', 409);
					}
					$updateAppointment = $db->prepare("UPDATE Cita SET Estado = 'Realizada' WHERE IdCita = :id");
					$updateAppointment->execute([':id' => $id]);
					$updateOrder = $db->prepare("UPDATE Pedido SET Estado = 'Realizado' WHERE IdPedido = :id");
					$updateOrder->execute([':id' => $orderId]);
					$existing = $db->prepare(
						"SELECT IdFinanzas FROM Finanzas WHERE IdPedido = :id AND Transaccion = 'Ingreso' LIMIT 1"
					);
					$existing->execute([':id' => $orderId]);
					$financeId = $existing->fetchColumn();
					if ($financeId) {
						$updateFinance = $db->prepare(
							"UPDATE Finanzas SET Estado = 'Confirmado', Fecha = CURRENT_DATE WHERE IdFinanzas = :id"
						);
						$updateFinance->execute([':id' => $financeId]);
					} else {
						$insertFinance = $db->prepare(
							"INSERT INTO Finanzas (IdUsuario, IdPedido, Transaccion, TipoIngreso, Nombre, Monto, Fecha, Estado)
							 SELECT IdUsuario, IdPedido, 'Ingreso', 'Servicio', CONCAT('Pedido #', IdPedido),
								Total, CURRENT_DATE, 'Confirmado'
							 FROM Pedido WHERE IdPedido = :id"
						);
						$insertFinance->execute([':id' => $orderId]);
					}
				} else {
					$updateAppointment = $db->prepare("UPDATE Cita SET Estado = 'Cancelada' WHERE IdCita = :id");
					$updateAppointment->execute([':id' => $id]);
					$updateOrder = $db->prepare("UPDATE Pedido SET Estado = 'Cancelado' WHERE IdPedido = :id");
					$updateOrder->execute([':id' => $orderId]);
					$updateFinance = $db->prepare(
						"UPDATE Finanzas SET Estado = 'Anulado'
						 WHERE IdPedido = :id AND Transaccion = 'Ingreso'"
					);
					$updateFinance->execute([':id' => $orderId]);
				}
				$db->commit();
			} catch (Throwable $error) {
				if ($db->inTransaction()) {
					$db->rollBack();
				}
				throw $error;
			}
			respond(['ok' => true]);
		case 'changeRole':
			$user = require_user($db);
			require_admin($user);
			$id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT);
			$role = (string) ($data['role'] ?? '');
			if ($id === false || $id === null || $id < 1
				|| !in_array($role, ['Cliente', 'Estilista', 'Administrador'], true)) {
				fail('Usuario o rol no válido.');
			}
			$existing = $db->prepare(
				"SELECT COUNT(*) FROM Rol WHERE IdUsuario = :id AND NombreRol = 'Administrador'"
			);
			$existing->execute([':id' => $id]);
			if ((int) $existing->fetchColumn() > 0 && $role !== 'Administrador') {
				$count = (int) $db->query(
					"SELECT COUNT(DISTINCT IdUsuario) FROM Rol WHERE NombreRol = 'Administrador'"
				)->fetchColumn();
				if ($count <= 1) {
					fail('Debe quedar al menos un administrador activo.', 409);
				}
			}
			$db->beginTransaction();
			try {
				$deleteRoles = $db->prepare('DELETE FROM Rol WHERE IdUsuario = :id');
				$deleteRoles->execute([':id' => $id]);
				$insertRole = $db->prepare('INSERT INTO Rol (IdUsuario, NombreRol) VALUES (:id, :role)');
				$insertRole->execute([':id' => $id, ':role' => $role]);
				$db->commit();
			} catch (Throwable $error) {
				$db->rollBack();
				throw $error;
			}
			respond(['ok' => true]);
		case 'deleteUser':
			$user = require_user($db);
			require_admin($user);
			$id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT);
			if ($id === false || $id === null || $id < 1) {
				fail('Usuario no válido.');
			}
			if ($id === $user['id']) {
				fail('No puedes eliminar tu propia cuenta desde esta sesión.', 409);
			}
			$admin = $db->prepare(
				"SELECT COUNT(*) FROM Rol WHERE IdUsuario = :id AND NombreRol = 'Administrador'"
			);
			$admin->execute([':id' => $id]);
			if ((int) $admin->fetchColumn() > 0) {
				$count = (int) $db->query(
					"SELECT COUNT(DISTINCT IdUsuario) FROM Rol WHERE NombreRol = 'Administrador'"
				)->fetchColumn();
				if ($count <= 1) {
					fail('Debe quedar al menos un administrador activo.', 409);
				}
			}
			$delete = $db->prepare('DELETE FROM Usuarios WHERE IdUsuario = :id');
			$delete->execute([':id' => $id]);
			if ($delete->rowCount() === 0) {
				fail('No se encontró el usuario solicitado.', 404);
			}
			respond(['ok' => true]);
		default:
			fail('Acción no encontrada.', 404);
	}
} catch (Throwable $error) {
	error_log('GlamHub API: ' . $error->getMessage());
	respond(['error' => 'Error del servidor local. Revisa Apache, MySQL y el registro de PHP.'], 500);
}
