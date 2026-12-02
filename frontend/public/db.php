<?php
declare(strict_types=1);

$host = getenv('GLAMHUB_DB_HOST') ?: 'localhost';
$port = (int) (getenv('GLAMHUB_DB_PORT') ?: '3307');
$database = getenv('GLAMHUB_DB_NAME') ?: 'glamhub';
$username = getenv('GLAMHUB_DB_USER') ?: 'root';
$password = getenv('GLAMHUB_DB_PASSWORD') ?: '';

return new PDO(
	"mysql:host={$host};port={$port};dbname={$database};charset=utf8mb4",
	$username,
	$password,
	[
		PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
		PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
		PDO::ATTR_EMULATE_PREPARES => false,
	]
);
