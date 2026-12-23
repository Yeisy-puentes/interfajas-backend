-- Solo en Interfajas, después de verificar respaldo. No modifica arreglos ni pagos.
CREATE TABLE IF NOT EXISTS auditoria_edicion_arreglo (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 id_arreglo INT NOT NULL,
 id_usuario INT NOT NULL,
 fecha_utc DATETIME(6) NOT NULL,
 anterior JSON NOT NULL,
 nuevo JSON NOT NULL,
 INDEX idx_auditoria_arreglo (id_arreglo, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS auditoria_edicion_pedido (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 id_pedido BIGINT UNSIGNED NOT NULL,
 id_usuario INT NOT NULL,
 fecha_utc DATETIME(6) NOT NULL,
 anterior JSON NOT NULL,
 nuevo JSON NOT NULL,
 INDEX idx_auditoria_pedido (id_pedido, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS migraciones_edicion_interfajas (
 clave VARCHAR(100) PRIMARY KEY
) ENGINE=InnoDB;
START TRANSACTION;
INSERT IGNORE INTO migraciones_edicion_interfajas (clave) VALUES ('permiso_precio_arreglo_v1');
SET @nueva_migracion = ROW_COUNT();
-- Habilitar edición inicialmente en cada rol con gestión del módulo.
-- Reejecutar la migración no restaura un permiso que el superadmin revocó.
UPDATE rol_permisos p JOIN roles r USING(id_rol)
 SET p.permisos = JSON_ARRAY_APPEND(p.permisos, '$', 'arreglos:editar')
 WHERE @nueva_migracion=1
 AND JSON_CONTAINS(p.permisos, JSON_QUOTE('arreglos:gestionar'))=1
 AND JSON_CONTAINS(p.permisos, JSON_QUOTE('arreglos:editar'))=0;
UPDATE rol_permisos p JOIN roles r USING(id_rol)
 SET p.permisos = JSON_ARRAY_APPEND(p.permisos, '$', 'pedidos:editar')
 WHERE @nueva_migracion=1
 AND JSON_CONTAINS(p.permisos, JSON_QUOTE('pedidos:gestionar'))=1
 AND JSON_CONTAINS(p.permisos, JSON_QUOTE('pedidos:editar'))=0;
COMMIT;
