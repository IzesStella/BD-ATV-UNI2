const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');
const app = express();
const port = 3000;

// Configuração do Docker
const url = 'mongodb://127.0.0.1:27017';
const client = new MongoClient(url);
const dbName = 'bibliotecaFinal';

app.use(express.json());
app.use(express.static('public'));

let db, authorsCol, booksCol;

async function connectDB() {
    try {
        await client.connect();
        console.log("✅ Conectado ao MongoDB (Docker)");
        db = client.db(dbName);
        authorsCol = db.collection('authors');
        booksCol = db.collection('books');
        
        // Garante performance e ISBN único
        await booksCol.createIndex({ isbn: 1 }, { unique: true });
    } catch (e) { console.error("Erro Conexão:", e); }
}
connectDB();

// ==========================================
// 1. ROTAS DE AUTOR
// ==========================================

// Criar Autor
app.post('/api/authors', async (req, res) => {
    try {
        const { name, birthdate, nationality } = req.body;
        // Cria autor com lista de livros vazia
        await authorsCol.insertOne({ name, birthdate: new Date(birthdate), nationality, books: [] });
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Listar Autores
app.get('/api/authors', async (req, res) => {
    const authors = await authorsCol.find().toArray();
    res.json(authors);
});

// Editar Autor Completo
app.put('/api/authors/:id', async (req, res) => {
    try {
        const id = new ObjectId(req.params.id);
        const { name, birthdate, nationality } = req.body;
        await authorsCol.updateOne(
            { _id: id },
            { $set: { name, birthdate: new Date(birthdate), nationality } }
        );
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Deletar Autor (Cascata: apaga livros junto)
app.delete('/api/authors/:id', async (req, res) => {
    try {
        const id = new ObjectId(req.params.id);
        await booksCol.deleteMany({ authorId: id }); // Mata os livros
        await authorsCol.deleteOne({ _id: id });     // Mata o autor
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ==========================================
// 2. ROTAS DE LIVRO
// ==========================================

// Criar Livro (Vincula ao Autor)
app.post('/api/books', async (req, res) => {
    try {
        const { title, authorId, publishedYear, genre, isbn } = req.body;
        
        // Validação ISBN
        const exists = await booksCol.findOne({ isbn });
        if (exists) return res.status(400).json({ error: "ISBN já existe!" });

        const result = await booksCol.insertOne({
            title, authorId: new ObjectId(authorId), publishedYear: parseInt(publishedYear), genre, isbn
        });

        // Adiciona ID do livro na lista do autor
        await authorsCol.updateOne({ _id: new ObjectId(authorId) }, { $push: { books: result.insertedId } });
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Listar Livros (Paginação + Busca)
app.get('/api/books', async (req, res) => {
    const search = req.query.search || "";
    const page = parseInt(req.query.page) || 1;
    const limit = 5; // Livros por página
    const skip = (page - 1) * limit;

    const query = search ? { title: { $regex: search, $options: 'i' } } : {};
    
    const total = await booksCol.countDocuments(query);
    
    // Join para trazer o nome do autor junto com o livro
    const books = await booksCol.aggregate([
        { $match: query },
        { $lookup: { from: "authors", localField: "authorId", foreignField: "_id", as: "authorData" } },
        { $skip: skip },
        { $limit: limit }
    ]).toArray();

    res.json({ books, total, totalPages: Math.ceil(total / limit) });
});

// Editar Livro (Lógica Inteligente de Troca de Autor)
app.put('/api/books/:id', async (req, res) => {
    try {
        const bookId = new ObjectId(req.params.id);
        const { title, authorId, publishedYear, genre, isbn } = req.body;
        const newAuthorId = new ObjectId(authorId);

        // Descobre quem era o autor antigo
        const oldBook = await booksCol.findOne({ _id: bookId });
        
        // Atualiza os dados do livro
        await booksCol.updateOne(
            { _id: bookId },
            { $set: { title, authorId: newAuthorId, publishedYear: parseInt(publishedYear), genre, isbn } }
        );

        // Se o usuário mudou o autor no Select, atualiza as referências
        if (oldBook.authorId.toString() !== authorId) {
            await authorsCol.updateOne({ _id: oldBook.authorId }, { $pull: { books: bookId } }); // Tira do antigo
            await authorsCol.updateOne({ _id: newAuthorId }, { $push: { books: bookId } });      // Põe no novo
        }

        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Deletar Livro (Remove referência do autor)
app.delete('/api/books/:id', async (req, res) => {
    try {
        const id = new ObjectId(req.params.id);
        const book = await booksCol.findOne({ _id: id });
        if (book) {
            await authorsCol.updateOne({ _id: book.authorId }, { $pull: { books: id } });
            await booksCol.deleteOne({ _id: id });
        }
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.listen(port, () => console.log(` Servidor Pronto: http://localhost:${port}`));