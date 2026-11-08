INSERT INTO users (name, email, password_hash, role) VALUES
  ('Administrador da Loja', 'admin@loja.com', '$2b$10$19mWituwkBUSv4H55scd5elbqL385lVCa5JmIxxC1SR17eCxnmdnm', 'admin'),
  ('Cliente Demonstração', 'cliente@loja.com', '$2b$10$4EqHTTuqLl1ITNPslSvPbOQGUIHQ4vcRNo5zR52wht3zMaNxN64A.', 'client');

INSERT INTO categories (name) VALUES
  ('Informática'),
  ('Games'),
  ('Acessórios'),
  ('Áudio');

INSERT INTO products (code, name, category_id, price, stock, image_url)
SELECT v.code, v.name, c.id, v.price, v.stock, v.image_url
FROM (VALUES
  ('PROD001', 'Teclado Mecânico RGB', 'Informática', 199.90, 15, 'https://placehold.co/400x300/png?text=Teclado+Mecanico'),
  ('PROD002', 'Mouse Gamer 7200 DPI', 'Games', 129.90, 25, 'https://placehold.co/400x300/png?text=Mouse+Gamer'),
  ('PROD003', 'Monitor 24 Polegadas Full HD', 'Informática', 749.00, 8, 'https://placehold.co/400x300/png?text=Monitor+24'),
  ('PROD004', 'Headset Gamer 7.1', 'Games', 249.90, 4, 'https://placehold.co/400x300/png?text=Headset+Gamer'),
  ('PROD005', 'Webcam Full HD 1080p', 'Informática', 189.90, 12, 'https://placehold.co/400x300/png?text=Webcam+Full+HD'),
  ('PROD006', 'Mousepad Extra Grande', 'Acessórios', 59.90, 40, 'https://placehold.co/400x300/png?text=Mousepad+XL'),
  ('PROD007', 'Hub USB 3.0 com 4 Portas', 'Acessórios', 79.90, 0, 'https://placehold.co/400x300/png?text=Hub+USB'),
  ('PROD008', 'Cadeira Gamer Ergonômica', 'Games', 1299.00, 5, 'https://placehold.co/400x300/png?text=Cadeira+Gamer'),
  ('PROD009', 'Caixa de Som Bluetooth', 'Áudio', 159.90, 20, 'https://placehold.co/400x300/png?text=Caixa+de+Som'),
  ('PROD010', 'Fone de Ouvido Bluetooth', 'Áudio', 219.90, 18, 'https://placehold.co/400x300/png?text=Fone+Bluetooth')
) AS v (code, name, category_name, price, stock, image_url)
JOIN categories c ON c.name = v.category_name
ORDER BY v.code;

INSERT INTO stock_movements (product_id, movement_type, quantity, previous_stock, resulting_stock, reason, user_id)
SELECT p.id, 'entry', p.stock, 0, p.stock, 'Estoque inicial', u.id
FROM products p
CROSS JOIN (SELECT id FROM users WHERE email = 'admin@loja.com') u
WHERE p.stock > 0;
