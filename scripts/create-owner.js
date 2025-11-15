const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const path = require('path');
const readline = require('readline');

// Create readline interface for user input
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

// Function to prompt for input
const question = (query) => new Promise((resolve) => rl.question(query, resolve));

async function createOwner() {
    try {
        // Get database path
        const dbPath = path.resolve(__dirname, '../db/pos_database.db');
        
        // Connect to database
        const db = new sqlite3.Database(dbPath, async (err) => {
            if (err) {
                console.error('Error connecting to database:', err.message);
                process.exit(1);
            }
            
            try {
                // Get username and password
                const username = await question('Enter owner username: ');
                const password = await question('Enter owner password: ');
                
                if (!username || !password) {
                    throw new Error('Username and password are required');
                }
                
                if (password.length < 8) {
                    throw new Error('Password must be at least 8 characters long');
                }
                
                // Hash password
                const hashedPassword = bcrypt.hashSync(password, 10);
                
                // Check if user already exists
                db.get('SELECT username FROM users WHERE username = ?', [username], (err, row) => {
                    if (err) {
                        throw err;
                    }
                    
                    if (row) {
                        throw new Error(`User ${username} already exists`);
                    }
                    
                    // Create user
                    db.run('INSERT INTO users (username, password, role) VALUES (?, ?, ?)',
                        [username, hashedPassword, 'OWNER'],
                        function(err) {
                            if (err) {
                                throw err;
                            }
                            
                            console.log(`\nOwner account created successfully:`);
                            console.log(`Username: ${username}`);
                            console.log(`Role: OWNER`);
                            console.log('\nYou can now use these credentials to log in.');
                            
                            // Close database and readline
                            db.close();
                            rl.close();
                        });
                });
                
            } catch (error) {
                console.error('Error:', error.message);
                db.close();
                rl.close();
                process.exit(1);
            }
        });
        
    } catch (error) {
        console.error('Error:', error.message);
        rl.close();
        process.exit(1);
    }
}

// Run the script
console.log('Create Owner Account\n');
createOwner();