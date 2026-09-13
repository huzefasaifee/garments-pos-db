const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const uploadsDirectory = path.resolve(__dirname, '../../public/uploads/products');
const publicPrefix = '/uploads/products';

function ensureUploadsDirectory() {
    fs.mkdirSync(uploadsDirectory, { recursive: true });
}

function saveImage(file, productId) {
    ensureUploadsDirectory();
    const extension = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    const filename = `product-${productId}-${crypto.randomUUID()}${extension}`;
    fs.writeFileSync(path.join(uploadsDirectory, filename), file.buffer);
    return filename;
}

function deleteImage(filename) {
    if (!filename) return;
    const safeFilename = path.basename(filename);
    const filePath = path.join(uploadsDirectory, safeFilename);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
}

function getImageUrl(filename) {
    if (!filename) return null;
    const baseUrl = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
    return `${baseUrl}${publicPrefix}/${encodeURIComponent(path.basename(filename))}`;
}

module.exports = { saveImage, deleteImage, getImageUrl };
