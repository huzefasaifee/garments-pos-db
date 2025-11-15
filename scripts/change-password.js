const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const path = require('path');
const readline = require('readline');

// Create readline interface for secure input
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

// Function to prompt for input
const question = (query) => new Promise((resolve) => rl.question(query, resolve));

async function changePassword() {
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
                // Get username and verify current password
                const username = await question('Enter username: ');
                const currentPassword = await question('Enter current password: ');
                
                // Get user from database
                db.get('SELECT * FROM users WHERE username = ?', [username], async (err, user) => {
                    if (err) {
                        throw err;
                    }
                    
                    if (!user) {
                        throw new Error('User not found');
                    }
                    
                    // Verify current password
                    const isValid = bcrypt.compareSync(currentPassword, user.password);
                    if (!isValid) {
                        throw new Error('Current password is incorrect');
                    }

                    // If changing owner password, verify user is owner
                    if (user.role === 'OWNER') {
                        // Get the role of the user making the change
                        console.log('\nChanging owner password requires owner verification.');
                        const verifyUsername = await question('Enter owner username for verification: ');
                        const verifyPassword = await question('Enter owner password for verification: ');

                        const verifyUser = await new Promise((resolve, reject) => {
                            db.get('SELECT * FROM users WHERE username = ? AND role = ?', 
                                [verifyUsername, 'OWNER'], 
                                (err, row) => {
                                    if (err) reject(err);
                                    resolve(row);
                                });
                        });

                        if (!verifyUser || !bcrypt.compareSync(verifyPassword, verifyUser.password)) {
                            throw new Error('Owner verification failed');
                        }
                    }
                    
                    // Get and verify new password
                    const newPassword = await question('\nEnter new password (min 8 characters): ');
                    const confirmPassword = await question('Confirm new password: ');
                    
                    if (newPassword.length < 8) {
                        throw new Error('Password must be at least 8 characters long');
                    }
                    
                    if (newPassword !== confirmPassword) {
                        throw new Error('Passwords do not match');
                    }
                    
                    // Hash new password
                    const hashedPassword = bcrypt.hashSync(newPassword, 10);
                    
                    // Update password
                    db.run('UPDATE users SET password = ? WHERE username = ?',
                        [hashedPassword, username],
                        function(err) {
                            if (err) {
                                throw err;
                            }
                            
                            console.log('\nPassword updated successfully!');
                            db.close();
                            rl.close();
                        });
                });
                
            } catch (error) {
                console.error('\nError:', error.message);
                db.close();
                rl.close();
                process.exit(1);
            }
        });
        
    } catch (error) {
        console.error('\nError:', error.message);
        rl.close();
        process.exit(1);
    }
}

// Run the script
console.log('Change Password\n');
changePassword();